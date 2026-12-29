import { Readable } from 'node:stream';
import { setTimeout as wait } from 'node:timers/promises';
import { WebSocket } from 'ws';
import { FRAME_HEADER_BYTES, type Capabilities, type ClientMessage, type Command, type FrameKind, type ServerMessage, type SessionEvent, type SessionSummary } from '../../../shared/protocol.ts';
import { WS_PROTOCOL, WS_TOKEN_PREFIX } from '../../auth.ts';
import { UserError, type ProviderSession, type SessionOutput } from '../provider.ts';
import type { LinkedHub } from './hub.ts';

/** A tunnel can drop a connection for a moment. The session on the other computer goes on meanwhile. */
const RECONNECT_WAITS_MS = [0, 500, 1000, 2000, 4000, 8000];
const CONNECT_MS = 20_000;

/** A session that runs on a linked computer. */
export class RemoteSession implements ProviderSession {
  readonly capabilities: Capabilities;
  readonly presetLabel: string;
  readonly #hub: LinkedHub;
  readonly #id: string;
  readonly #output: SessionOutput;
  /** Names the linked computer gave to finished downloads. */
  readonly #files = new Map<string, string>();
  #socket?: WebSocket;
  #ended = false;
  #closing?: Promise<void>;

  private constructor(hub: LinkedHub, session: SessionSummary, output: SessionOutput) {
    this.#hub = hub;
    this.#id = session.id;
    this.capabilities = session.capabilities;
    this.presetLabel = session.presetLabel;
    this.#output = output;
  }

  static async start(hub: LinkedHub, request: object, output: SessionOutput): Promise<RemoteSession> {
    const response = await hub.call('/api/sessions', { method: 'POST', body: JSON.stringify(request), headers: { 'content-type': 'application/json' } }, 180_000);
    const session = new RemoteSession(hub, (await response.json()) as SessionSummary, output);
    try {
      await session.#connect();
      return session;
    } catch (error) {
      await session.close();
      throw error;
    }
  }

  command(command: Command): void { this.#send(command); }
  restartVideo(): void { this.#send({ type: 'restartVideo' }); }

  async screenshot(): Promise<Buffer> {
    const response = await this.#hub.call(`/api/sessions/${this.#id}/screenshot`, { method: 'POST' }, 60_000);
    return Buffer.from(await response.arrayBuffer());
  }

  async openDownload(downloadId: string): Promise<Readable> {
    const file = this.#files.get(downloadId);
    if (!file) throw new UserError(404, 'notFound', 'This download does not exist.');
    const response = await this.#hub.call(`/api/files/${file}`, {}, 600_000);
    return Readable.fromWeb(response.body as never);
  }

  async installApp(fileName: string, content: Readable): Promise<void> {
    const body = Readable.toWeb(content) as unknown as BodyInit;
    await this.#hub.call(`/api/sessions/${this.#id}/apps?name=${encodeURIComponent(fileName)}`, { method: 'POST', body, duplex: 'half', headers: { 'content-type': 'application/octet-stream' } } as RequestInit, 900_000);
  }

  close(): Promise<void> {
    this.#closing ??= (async () => {
      // If the other computer cannot be reached, its own idle limit ends the session there.
      if (!this.#ended) await this.#hub.call(`/api/sessions/${this.#id}`, { method: 'DELETE' }, 30_000).catch(() => undefined);
      this.#socket?.terminate();
    })();
    return this.#closing;
  }

  #send(message: ClientMessage): void {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(message));
  }

  /** Resolves when the other computer has told the state of the session. */
  #connect(): Promise<void> {
    const { url, token } = this.#hub;
    const socket = new WebSocket(`${url.replace(/^http/, 'ws')}/api/sessions/${this.#id}/live`, [WS_PROTOCOL, WS_TOKEN_PREFIX + token], { handshakeTimeout: CONNECT_MS });
    this.#socket = socket;
    return new Promise<void>((resolve, reject) => {
      let ready = false;
      socket.on('message', (data: Buffer, binary) => {
        if (this.#closing || this.#ended) return;
        if (binary) return this.#onFrame(data);
        const message = JSON.parse(data.toString()) as ServerMessage;
        if (message.type !== 'snapshot') return this.#onEvent(message);
        const { state } = message;
        for (const event of [
          { type: 'viewport', ...state.viewport }, { type: 'tabs', tabs: state.tabs }, { type: 'dialogs', dialogs: state.dialogs }, { type: 'menu', menu: state.menu },
          { type: 'apps', apps: state.apps }, { type: 'connection', speed: state.connection },
          ...state.console.map((entry) => ({ type: 'console', entry }) as const), ...state.network.map((entry) => ({ type: 'network', entry }) as const),
          ...state.downloads.map((download) => ({ type: 'download', download }) as const),
        ] satisfies SessionEvent[]) this.#onEvent(event);
        ready = true;
        resolve();
      });
      socket.on('error', (error) => { if (!ready) reject(error); });
      socket.on('close', () => {
        if (!ready) reject(new UserError(502, 'linkLost', `The connection to ${this.#hub.name} was lost.`));
        else if (!this.#ended && !this.#closing) void this.#reconnect();
      });
    });
  }

  async #reconnect(): Promise<void> {
    for (const delay of RECONNECT_WAITS_MS) {
      await wait(delay);
      if (this.#closing || this.#ended) return;
      if (await this.#connect().then(() => true, () => false)) return;
    }
    this.#end('deviceLost');
  }

  #onFrame(data: Buffer): void {
    if (data.length <= FRAME_HEADER_BYTES) return;
    this.#send({ type: 'ack', seq: data.readUInt32BE(0) });
    this.#output.frame({ width: data.readUInt16BE(4), height: data.readUInt16BE(6), kind: data[8] as FrameKind, data: data.subarray(FRAME_HEADER_BYTES) });
  }

  #onEvent(event: SessionEvent): void {
    // This hub reports a finished installation itself.
    if (event.type === 'notice' && event.notice.code === 'appInstalled') return;
    if (event.type === 'ended') return this.#end(event.reason === 'serverStopped' ? 'deviceLost' : event.reason);
    if (event.type === 'download' && event.download.fileId) {
      if (this.#files.has(event.download.id)) return;
      const { fileId, ...download } = event.download;
      this.#files.set(download.id, fileId!);
      return this.#output.event({ type: 'download', download });
    }
    this.#output.event(event);
  }

  #end(reason: Extract<SessionEvent, { type: 'ended' }>['reason']): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#output.event({ type: 'ended', reason });
  }
}
