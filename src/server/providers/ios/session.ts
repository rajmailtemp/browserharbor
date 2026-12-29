import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { FrameKind, type Capabilities, type Command, type ConsoleEntry, type InstalledApp, type NoticeCode } from '../../../shared/protocol.ts';
import { jpegSize } from '../jpeg.ts';
import { normalizeLink } from '../links.ts';
import { UserError, type ProviderSession, type SessionOutput } from '../provider.ts';
import { unpackApp } from './appFile.ts';
import { TouchRecorder, typedBy, wheelSwipe, type Step } from './gestures.ts';
import { couldBeFrom, logArguments, parseCrashReport, parseLogLine, printedReason, type LogLine } from './logs.ts';
import { simctl } from './mac.ts';
import { watchPictures } from './mjpeg.ts';
import type { Wda } from './wda.ts';

const FIRST_PICTURE_MS = 30_000;
const INSTALL_MS = 180_000;
const LOG_LINES_PER_SECOND = 100;
const WHEEL_WAIT_MS = 80;
const CRASH_CHECK_MS = 1000;
/** How long to wait for the crash report by macOS. A busy Mac writes it late or never. */
const CRASH_REPORT_MS = 8000;
const LAST_LINES = 20;
const CRASH_FOLDER = path.join(homedir(), 'Library', 'Logs', 'DiagnosticReports');

interface App extends InstalledApp { executable: string; log?: ChildProcess; output?: ChildProcess | undefined; crashShown?: boolean }

export interface IosSessionOptions {
  udid: string;
  wda: Wda;
  picturesPort: number;
  capabilities: Capabilities;
  presetLabel: string;
  output: SessionOutput;
  /** Called once. Removes the simulator. */
  onClosed: () => Promise<void>;
}

/** One session on an iPhone or iPad simulator. */
export class IosSession implements ProviderSession {
  readonly capabilities: Capabilities;
  readonly presetLabel: string;
  readonly #o: IosSessionOptions;
  readonly #apps = new Map<string, App>();
  readonly #touch = new TouchRecorder();
  readonly #seenCrashes = new Set<string>();
  /** The upright screen, in points. */
  #points = { width: 0, height: 0 };
  /** The picture, in pixels. The dashboard measures touches in these. */
  #viewport = { width: 0, height: 0 };
  #stopPictures?: () => void;
  #crashTimer?: NodeJS.Timeout;
  #logTimer?: NodeJS.Timeout;
  #logId = 0;
  #logBudget = LOG_LINES_PER_SECOND;
  #logSkipped = false;
  #landscape = false;
  #locked = false;
  #text = '';
  #wheel: { x: number; y: number; dx: number; dy: number } | null = null;
  /** Touches, keys and buttons, in the order they were made. */
  #input: Promise<unknown> = Promise.resolve();
  /** Slow actions such as installing. Touches do not wait for them. */
  #queue: Promise<unknown> = Promise.resolve();
  #closing?: Promise<void>;

  constructor(options: IosSessionOptions) {
    this.#o = options;
    this.capabilities = options.capabilities;
    this.presetLabel = options.presetLabel;
  }

  async start(url?: string): Promise<void> {
    const { wda, output, picturesPort } = this.#o;
    const size = await wda.screen();
    this.#points = { width: Math.min(size.width, size.height), height: Math.max(size.width, size.height) };
    for (const file of await readdir(CRASH_FOLDER).catch(() => [])) this.#seenCrashes.add(file);
    let shown!: () => void;
    const first = new Promise<void>((resolve) => { shown = resolve; });
    let last: Buffer | null = null;
    this.#stopPictures = watchPictures(picturesPort, (data) => {
      // The stream repeats the same picture while nothing happens.
      if (last?.equals(data)) return;
      last = data;
      const size = jpegSize(data);
      if (!size) return;
      if (size.width !== this.#viewport.width || size.height !== this.#viewport.height) {
        this.#viewport = size;
        output.event({ type: 'viewport', ...size });
      }
      output.frame({ kind: FrameKind.picture, data, ...size });
      shown();
    });
    const late = new Promise<never>((_, reject) => setTimeout(() => reject(new UserError(504, 'noPicture', 'The simulator did not send its screen. Try again.')), FIRST_PICTURE_MS).unref());
    await Promise.race([first, late]);
    this.#logTimer = setInterval(() => { this.#logBudget = LOG_LINES_PER_SECOND; this.#logSkipped = false; }, 1000);
    this.#crashTimer = setInterval(() => void this.#findCrashes(), CRASH_CHECK_MS);
    if (url) await this.#openLink(url);
  }

  command(command: Command): void {
    if (this.#closing) return;
    const { wda } = this.#o;
    switch (command.type) {
      case 'pointer': {
        if (command.button !== 'left') return;
        const { x, y } = this.#toPoints(command.x, command.y);
        if (command.action === 'down') return this.#touch.down(x, y, Date.now());
        if (command.action === 'move') return this.#touch.move(x, y, Date.now());
        const steps = this.#touch.up(x, y, Date.now());
        return steps ? this.#play(steps) : undefined;
      }
      case 'wheel': return this.#scroll(command.x, command.y, command.dx, command.dy);
      case 'key': return command.action === 'down' ? this.#type(typedBy(command.key)) : undefined;
      case 'text': return this.#type(command.text);
      case 'button':
        if (command.button === 'home') return this.#act(() => { this.#locked = false; return wda.post('/wda/homescreen'); });
        if (command.button === 'power') return this.#act(async () => { await wda.post(this.#locked ? '/wda/unlock' : '/wda/lock'); this.#locked = !this.#locked; });
        return;
      case 'rotate': return this.#act(async () => {
        await wda.post('/orientation', { orientation: this.#landscape ? 'PORTRAIT' : 'LANDSCAPE' });
        this.#landscape = !this.#landscape;
      });
      case 'navigate': return this.#later(() => this.#openLink(command.url));
      case 'app': return this.#later(() => this.#appAction(command.action, command.appId));
      case 'location': return this.#later(() => simctl(['location', this.#o.udid, 'set', `${command.latitude},${command.longitude}`]));
    }
  }

  screenshot(): Promise<Buffer> { return this.#o.wda.screenshot(); }
  openDownload(): Promise<Readable> { return Promise.reject(new Error('Phones have no downloads list.')); }

  installApp(fileName: string, content: Readable): Promise<void> {
    const work = this.#queue.then(() => this.#install(fileName, content));
    this.#queue = work.catch(() => undefined);
    return work;
  }

  close(): Promise<void> {
    this.#closing ??= (async () => {
      clearInterval(this.#logTimer);
      clearInterval(this.#crashTimer);
      this.#stopPictures?.();
      for (const app of this.#apps.values()) stopWatching(app);
      await this.#o.onClosed();
    })();
    return this.#closing;
  }

  // ---- Input ----

  #toPoints(x: number, y: number): { x: number; y: number } {
    const wide = this.#viewport.width > this.#viewport.height;
    const screen = this.#screen(wide);
    return { x: Math.round((x / (this.#viewport.width || 1)) * screen.width), y: Math.round((y / (this.#viewport.height || 1)) * screen.height) };
  }
  #screen(wide = this.#viewport.width > this.#viewport.height): { width: number; height: number } {
    return wide ? { width: this.#points.height, height: this.#points.width } : this.#points;
  }

  #act(work: () => Promise<unknown>): void {
    this.#input = this.#input.then(async () => { if (!this.#closing) await work(); }).catch((error: Error) => this.#failed(error));
  }
  #play(steps: Step[]): void { this.#act(() => this.#o.wda.touch(steps)); }

  /** Keys that arrive while the phone is still busy with earlier ones are typed together. */
  #type(text: string): void {
    if (!text) return;
    const waiting = this.#text !== '';
    this.#text += text;
    if (waiting) return;
    this.#act(async () => {
      const typed = this.#text;
      this.#text = '';
      await this.#o.wda.type(typed);
    });
  }

  #scroll(x: number, y: number, dx: number, dy: number): void {
    const from = this.#toPoints(x, y);
    const by = this.#toPoints(dx, dy);
    if (this.#wheel) { this.#wheel.dx += by.x; this.#wheel.dy += by.y; return; }
    this.#wheel = { ...from, dx: by.x, dy: by.y };
    this.#act(async () => {
      await new Promise((resolve) => setTimeout(resolve, WHEEL_WAIT_MS));
      const wheel = this.#wheel!;
      this.#wheel = null;
      if (wheel.dx || wheel.dy) await this.#o.wda.touch(wheelSwipe(wheel.x, wheel.y, wheel.dx, wheel.dy, this.#screen()));
    });
  }

  // ---- Slow actions ----

  #later(work: () => Promise<unknown>): void {
    this.#queue = this.#queue.then(async () => { if (!this.#closing) await work(); }).catch((error: Error) => this.#failed(error));
  }
  #failed(error: Error): void { if (!this.#closing) this.#notice('commandFailed', error.message.split('\n')[0]); }

  async #openLink(link: string): Promise<void> {
    const url = normalizeLink(link);
    if (!url) return this.#notice('linkBlocked');
    await simctl(['openurl', this.#o.udid, url]).catch(() => this.#notice('navigationFailed', 'No app on this iPhone opens this address.'));
  }

  async #install(fileName: string, content: Readable): Promise<void> {
    const folder = await mkdtemp(path.join(tmpdir(), 'browserharbor-app-'));
    try {
      const app = await unpackApp(fileName, content, folder);
      await simctl(['install', this.#o.udid, app.folder], INSTALL_MS).catch((error: Error) => { throw new UserError(422, 'installFailed', `The simulator refused this app. ${error.message}`); });
      const before = this.#apps.get(app.id);
      if (before) stopWatching(before);
      const { id, name, version, executable } = app;
      const installed: App = { id, name, version, executable };
      this.#apps.set(id, installed);
      installed.log = this.#follow(logArguments(this.#o.udid, executable), (line) => { const entry = parseLogLine(line); if (entry) this.#log(entry); });
      this.#showApps();
      this.#open(installed);
    } finally {
      await rm(folder, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  /** Starts an app. What it prints comes back through the same program. */
  #open(app: App): void {
    app.output?.kill();
    app.crashShown = false;
    const last: string[] = [];
    const output = this.#follow(['simctl', 'launch', '--console-pty', '--terminate-running-process', this.#o.udid, app.id], (line) => {
      if (!line.trim() || line.startsWith(`${app.id}: `)) return;
      if (last.push(line) > LAST_LINES) last.shift();
      this.#log({ level: 'log', text: line, source: app.name, time: Date.now() });
    });
    app.output = output;
    // This program ends together with the app. If nobody stopped the app, it has crashed.
    output.on('close', () => {
      if (app.output !== output || this.#closing) return;
      app.output = undefined;
      if (last.some((line) => line.includes('An error was encountered processing the command'))) return this.#notice('commandFailed', `${app.name} could not be opened.`);
      setTimeout(() => {
        if (!app.crashShown && !app.output && this.#apps.has(app.id) && !this.#closing) this.#showCrash(app, printedReason(last) || 'the app closed without giving a reason');
      }, CRASH_REPORT_MS).unref();
    });
  }

  #showCrash(app: App, reason: string): void {
    app.crashShown = true;
    this.#log({ level: 'error', text: `Crash: ${reason}`, source: app.name, time: Date.now() });
    this.#notice('appCrashed', app.name);
  }

  #follow(args: string[], onLine: (line: string) => void): ChildProcess {
    // Without a terminal, an app keeps what it prints until it has a few thousand letters.
    const child = spawn('xcrun', args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, SIMCTL_CHILD_NSUnbufferedIO: 'YES' } });
    child.on('error', (error) => this.#failed(error));
    for (const stream of [child.stdout, child.stderr]) createInterface({ input: stream }).on('line', onLine);
    return child;
  }

  async #appAction(action: Extract<Command, { type: 'app' }>['action'], id: string): Promise<void> {
    const { udid } = this.#o;
    const app = this.#apps.get(id);
    if (!app) return this.#notice('commandFailed', 'This app was not installed in this session.');
    if (action === 'open') return this.#open(app);
    app.output?.kill();
    app.output = undefined;
    await simctl(['terminate', udid, id]).catch(() => undefined);
    if (action === 'clear') {
      const data = (await simctl(['get_app_container', udid, id, 'data'])).trim();
      // The folder must be inside this simulator before anything in it is deleted.
      if (!data.includes(`/Devices/${udid}/data/Containers/Data/`)) throw new Error('The app’s data could not be found.');
      for (const entry of await readdir(data)) if (!entry.startsWith('.com.apple')) await rm(path.join(data, entry), { recursive: true, force: true });
      await simctl(['privacy', udid, 'reset', 'all', id]).catch(() => undefined);
    }
    if (action === 'remove') {
      await simctl(['uninstall', udid, id]);
      stopWatching(app);
      this.#apps.delete(id);
      this.#showApps();
    }
  }

  // ---- Reporting ----

  /** macOS writes a report when an app on a simulator crashes, however the app was started. */
  async #findCrashes(): Promise<void> {
    for (const file of await readdir(CRASH_FOLDER).catch(() => [])) {
      if (!file.endsWith('.ips') || this.#seenCrashes.has(file)) continue;
      const app = [...this.#apps.values()].find((item) => file.startsWith(`${item.executable}-`));
      const full = path.join(CRASH_FOLDER, file);
      // Reports of a program with a similar name, or one that is still being written.
      const report = app && Date.now() - (await stat(full).then((info) => info.mtimeMs, () => Date.now())) > 300 ? parseCrashReport(await readFile(full, 'utf8').catch(() => '')) : null;
      if (app && !report) continue;
      this.#seenCrashes.add(file);
      if (!app || !report || !couldBeFrom(report.path, this.#o.udid)) continue;
      if (!app.crashShown) this.#showCrash(app, report.reason);
    }
  }

  #log(line: LogLine): void {
    if (this.#closing) return;
    if (this.#logBudget-- <= 0) {
      if (!this.#logSkipped) this.#notice('logSkipped');
      this.#logSkipped = true;
      return;
    }
    this.#o.output.event({ type: 'console', entry: { id: ++this.#logId, ...line, text: line.text.slice(0, 10_000) } satisfies ConsoleEntry });
  }

  #showApps(): void { this.#o.output.event({ type: 'apps', apps: [...this.#apps.values()].map(({ id, name, version }) => ({ id, name, version })) }); }
  #notice(code: NoticeCode, detail?: string): void { this.#o.output.event({ type: 'notice', notice: detail ? { code, detail } : { code } }); }
}

function stopWatching(app: App): void {
  const { output } = app;
  app.output = undefined;
  app.log?.kill();
  output?.kill();
}
