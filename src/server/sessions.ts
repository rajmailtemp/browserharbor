import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { applyEvent, emptyState, FrameKind, type Command, type CreateSession, type EndReason, type ServerMessage, type SessionEvent, type SessionState, type SessionSummary } from '../shared/protocol.ts';
import { UserError, type Frame, type ProviderSession, type SessionProvider } from './providers/provider.ts';
import { canAccess, type Actor, type FileRecord, type SessionRecord, type Store } from './store.ts';

/** Someone watching a session. */
export interface Viewer {
  message(message: ServerMessage): void;
  frame(frame: Frame): void;
  close(): void;
}

interface Live {
  record: SessionRecord;
  /** Missing while the browser is still starting. */
  session?: ProviderSession;
  state: SessionState;
  lastFrame?: Frame;
  viewers: Set<Viewer>;
  lastActivity: number;
  warned: boolean;
  ending?: Promise<void>;
  videoRestart?: NodeJS.Timeout;
  videoRestartAgain?: boolean;
}

/** Starting video again interrupts every viewer for a moment, so it happens at most this often. */
const VIDEO_RESTART_MS = 500;

export interface SessionManagerOptions { store: Store; providers: SessionProvider[]; maxSessions: number; idleTimeoutMs: number; filesDir: string }

export class SessionManager {
  readonly #o: SessionManagerOptions;
  readonly #live = new Map<string, Live>();
  readonly #starting = new Set<Promise<unknown>>();
  readonly #idleTimer: NodeJS.Timeout;
  #stopped = false;

  constructor(options: SessionManagerOptions) {
    this.#o = options;
    options.store.endLeftovers(Date.now());
    this.#idleTimer = setInterval(() => this.#closeIdle(), Math.min(5000, options.idleTimeoutMs / 4));
    this.#idleTimer.unref();
  }

  list(actor: Actor): SessionSummary[] {
    return this.#o.store.recentSessions(actor, 50).map(summary);
  }

  get(actor: Actor, id: string): SessionSummary {
    return summary(this.#record(actor, id));
  }

  async create(actor: Actor, request: CreateSession): Promise<SessionSummary> {
    if (this.#stopped) throw new UserError(503, 'stopping', 'BrowserHarbor is shutting down.');
    // Counted before any waiting, so requests arriving together cannot pass the limit.
    if (this.#live.size >= this.#o.maxSessions) throw new UserError(409, 'tooManySessions', `All ${this.#o.maxSessions} sessions are in use. End one and try again.`);
    const id = randomUUID();
    const live: Live = { record: undefined as unknown as SessionRecord, state: emptyState(), viewers: new Set(), lastActivity: Date.now(), warned: false };
    this.#live.set(id, live);
    const work = this.#start(actor, id, live, request);
    this.#starting.add(work);
    try {
      return await work;
    } catch (error) {
      this.#live.delete(id);
      throw error;
    } finally {
      this.#starting.delete(work);
    }
  }

  async #start(actor: Actor, id: string, live: Live, request: CreateSession): Promise<SessionSummary> {
    const { provider, target } = await this.#findTarget(request.targetId);
    if (target.busy) throw new UserError(409, 'busy', `${target.name} is being used in another session.`);
    let endedEarly = false;
    const session = await provider.start(request, {
      event: (event) => {
        if (event.type === 'ended' && !live.session) endedEarly = true;
        else this.#onEvent(live, event);
      },
      frame: (frame) => {
        // Old video frames are useless to a new viewer, who gets a fresh key frame instead.
        if (frame.kind === FrameKind.picture) live.lastFrame = frame;
        for (const viewer of live.viewers) viewer.frame(frame);
      },
    });
    if (this.#stopped || endedEarly) {
      await session.close();
      throw this.#stopped ? new UserError(503, 'stopping', 'BrowserHarbor is shutting down.') : new UserError(500, 'startFailed', 'The browser closed while it was starting.');
    }
    live.record = {
      id, ownerId: actor.userId, workspaceId: actor.workspaceId, providerId: provider.id,
      engine: target.engine, targetName: target.name, targetVersion: target.version, presetLabel: session.presetLabel,
      capabilities: session.capabilities, state: 'running', endReason: null, createdAt: Date.now(), endedAt: null,
    };
    live.session = session;
    live.lastActivity = Date.now();
    this.#o.store.addSession(live.record);
    return summary(live.record);
  }

  /** Starts watching. Returns a function that stops watching. */
  watch(actor: Actor, id: string, viewer: Viewer): () => void {
    const live = this.#running(actor, id);
    live.viewers.add(viewer);
    viewer.message({ type: 'snapshot', session: summary(live.record), state: live.state });
    // A page that does not change sends no new pictures, so show the last one.
    if (live.lastFrame) viewer.frame(live.lastFrame);
    else this.restartVideo(actor, id);
    return () => live.viewers.delete(viewer);
  }

  /** Asks for a video frame that needs no earlier ones. Requests close together share one. */
  restartVideo(actor: Actor, id: string): void {
    // This also runs from timers and late messages, when the session may just have ended.
    const live = this.#live.get(id);
    if (!live?.session?.restartVideo || live.ending || !canAccess(actor, live.record)) return;
    // The key frame of the last restart may already be gone, so a request is delayed but never dropped.
    if (live.videoRestart) { live.videoRestartAgain = true; return; }
    live.session.restartVideo();
    live.videoRestart = setTimeout(() => {
      live.videoRestart = undefined;
      if (live.videoRestartAgain && !live.ending) { live.videoRestartAgain = false; this.restartVideo(actor, id); }
    }, VIDEO_RESTART_MS);
  }

  command(actor: Actor, id: string, command: Command): void {
    const live = this.#running(actor, id);
    live.lastActivity = Date.now();
    live.warned = false;
    live.session.command(command);
  }

  async screenshot(actor: Actor, id: string): Promise<{ file: FileRecord; data: Buffer }> {
    const live = this.#running(actor, id);
    live.lastActivity = Date.now();
    const data = await live.session.screenshot();
    const file = this.#newFile(live.record, 'screenshot', `${live.record.targetName.replace(/[^\w.-]+/g, '-')}-${new Date().toISOString().replace(/[:.]/g, '-')}.png`);
    await writeFile(file.path, data);
    file.size = data.length;
    this.#o.store.addFile(file);
    return { file, data };
  }

  async installApp(actor: Actor, id: string, fileName: string, content: Readable): Promise<void> {
    const live = this.#running(actor, id);
    if (!live.session.installApp) throw new UserError(400, 'notSupported', 'Apps cannot be installed in this session.');
    live.lastActivity = Date.now();
    await live.session.installApp(fileName, content);
    this.#onEvent(live, { type: 'notice', notice: { code: 'appInstalled', detail: fileName } });
  }

  file(actor: Actor, id: string): FileRecord {
    const file = this.#o.store.getFile(id);
    if (!file || !canAccess(actor, file)) throw new UserError(404, 'notFound', 'This file does not exist.');
    return file;
  }

  async end(actor: Actor, id: string): Promise<void> {
    const record = this.#record(actor, id);
    const live = this.#live.get(id);
    if (live && record.state === 'running') await this.#end(live, 'closed');
  }

  /** Removes files older than the given time from disk and from the database. */
  async deleteFilesBefore(time: number): Promise<void> {
    for (const file of this.#o.store.takeFilesBefore(time)) await rm(file.path, { force: true });
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    clearInterval(this.#idleTimer);
    await Promise.allSettled(this.#starting);
    await Promise.all([...this.#live.values()].map((live) => this.#end(live, 'serverStopped')));
  }

  #onEvent(live: Live, event: SessionEvent): void {
    if (event.type === 'ended') return void this.#end(live, event.reason);
    if (event.type === 'download' && event.download.state === 'done' && !event.download.fileId) return void this.#keepDownload(live, event.download.id, event.download.name);
    live.state = applyEvent(live.state, event);
    for (const viewer of live.viewers) viewer.message(event);
  }

  async #keepDownload(live: Live, id: string, name: string): Promise<void> {
    if (!live.session) return;
    const file = this.#newFile(live.record, 'download', name);
    try {
      await pipeline(await live.session.openDownload(id), createWriteStream(file.path));
      file.size = (await stat(file.path)).size;
      this.#o.store.addFile(file);
      this.#onEvent(live, { type: 'download', download: { id, name, state: 'done', fileId: file.id } });
    } catch {
      await rm(file.path, { force: true });
      this.#onEvent(live, { type: 'download', download: { id, name, state: 'failed' } });
    }
  }

  /** The name on disk is random. The original name comes from a website, so it is only ever shown as text. */
  #newFile(record: SessionRecord, kind: FileRecord['kind'], name: string): FileRecord {
    const id = randomUUID();
    return { id, sessionId: record.id, ownerId: record.ownerId, workspaceId: record.workspaceId, kind, name, path: path.join(this.#o.filesDir, id), size: 0, createdAt: Date.now() };
  }

  #end(live: Live, reason: EndReason): Promise<void> {
    live.ending ??= (async () => {
      const endedAt = Date.now();
      Object.assign(live.record, { state: 'ended', endReason: reason, endedAt });
      this.#o.store.endSession(live.record.id, reason, endedAt);
      for (const viewer of live.viewers) {
        viewer.message({ type: 'ended', reason });
        viewer.close();
      }
      clearTimeout(live.videoRestart);
      await live.session?.close();
      // The place is free only once the browser has really gone.
      this.#live.delete(live.record.id);
    })();
    return live.ending;
  }

  #closeIdle(): void {
    const { idleTimeoutMs } = this.#o;
    const warnAt = idleTimeoutMs - 60_000;
    for (const live of this.#live.values()) {
      if (!live.session || live.ending) continue;
      const idle = Date.now() - live.lastActivity;
      if (idle >= idleTimeoutMs) void this.#end(live, 'idle');
      else if (warnAt > 0 && idle >= warnAt && !live.warned) {
        live.warned = true;
        this.#onEvent(live, { type: 'notice', notice: { code: 'idleSoon' } });
      }
    }
  }

  async #findTarget(targetId: string) {
    for (const provider of this.#o.providers) {
      const target = (await provider.targets()).find((item) => item.id === targetId);
      if (target) return { provider, target };
    }
    throw new UserError(404, 'unknownTarget', 'This browser is not available on this computer.');
  }

  #record(actor: Actor, id: string): SessionRecord {
    const record = this.#o.store.getSession(id);
    // The same answer for "missing" and "not yours", so nobody can probe for other people's sessions.
    if (!record || !canAccess(actor, record)) throw new UserError(404, 'notFound', 'This session does not exist.');
    return record;
  }

  #running(actor: Actor, id: string): Live & { session: ProviderSession } {
    this.#record(actor, id);
    const live = this.#live.get(id);
    if (!live?.session || live.ending) throw new UserError(410, 'sessionEnded', 'This session has ended.');
    return live as Live & { session: ProviderSession };
  }
}

function summary(record: SessionRecord): SessionSummary {
  const { ownerId: _owner, workspaceId: _workspace, providerId: _provider, ...rest } = record;
  return rest;
}
