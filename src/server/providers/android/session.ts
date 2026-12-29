import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Socket } from 'node:net';
import { createInterface } from 'node:readline';
import { PassThrough, Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import type { Capabilities, Command, ConsoleEntry, InstalledApp, NoticeCode } from '../../../shared/protocol.ts';
import { UserError, type ProviderSession, type SessionOutput } from '../provider.ts';
import { quote, type AdbClient } from './adb.ts';
import { Guard } from './guard.ts';
import { BUTTONS, Keyboard } from './keys.ts';
import { normalizeLink } from '../links.ts';
import { LOGCAT_COMMAND, parseLogLine } from './logcat.ts';
import { Scrcpy } from './scrcpy.ts';
import { SlowProxy } from './slowProxy.ts';

const WHEEL_STEP_PX = 100;
const INSTALL_MS = 180_000;
/** How long Android may take to tell its own parts about a new app. A virtual phone that has just started needs about 12 seconds. */
const SETTLE_MS = { virtual: 20_000, real: 6000 };
/** A busy app can write thousands of lines a second, which would drown the dashboard. */
const LOG_LINES_PER_SECOND = 100;

interface App extends InstalledApp { uid: string }

export interface AndroidSessionOptions {
  adb: AdbClient;
  serial: string;
  apiLevel: number;
  capabilities: Capabilities;
  presetLabel: string;
  output: SessionOutput;
  /** True for a virtual phone, which is thrown away after the session and needs no cleaning. */
  disposable?: boolean;
  /** Called once, after the phone has been cleaned. */
  onClosed: () => Promise<void> | void;
}

/** One session on an Android phone or emulator. */
export class AndroidSession implements ProviderSession {
  readonly capabilities: Capabilities;
  readonly presetLabel: string;
  readonly #o: AndroidSessionOptions;
  readonly #apps = new Map<string, App>();
  readonly #forwarded = new Set<number>();
  #guard?: Guard;
  #screen?: Scrcpy;
  #keyboard?: Keyboard;
  #log?: Socket;
  #logId = 0;
  #logBudget = LOG_LINES_PER_SECOND;
  #logTimer?: NodeJS.Timeout;
  #viewport = { width: 0, height: 0 };
  #proxy?: SlowProxy;
  /** What was switched on before the session: Wi-Fi, mobile data, or both. */
  #radios?: string[];
  #clipboardUsed = false;
  /** Slow actions run one after another; touches and keys do not wait for them. */
  #queue: Promise<unknown> = Promise.resolve();
  #closing?: Promise<void>;

  constructor(options: AndroidSessionOptions) {
    this.#o = options;
    this.capabilities = options.capabilities;
    this.presetLabel = options.presetLabel;
  }

  async start(url?: string): Promise<void> {
    const { adb, serial, output } = this.#o;
    // First of all, so that whatever happens next is undone.
    this.#guard = await Guard.start(adb, serial);
    await adb.shell(serial, 'input keyevent 224; wm dismiss-keyguard');
    let shown!: () => void;
    let failed!: (error: Error) => void;
    const firstPicture = new Promise<void>((resolve, reject) => { shown = resolve; failed = reject; });
    this.#screen = await Scrcpy.start(adb, serial, { maxSize: 1280, bitRate: 4_000_000 }, {
      frame: (frame) => {
        if (frame.width !== this.#viewport.width || frame.height !== this.#viewport.height) {
          this.#viewport = { width: frame.width, height: frame.height };
          output.event({ type: 'viewport', ...this.#viewport });
        }
        output.frame(frame);
        shown();
      },
      ended: (error) => {
        failed(error ?? new Error('The phone stopped sending its screen.'));
        if (!this.#closing) output.event({ type: 'ended', reason: 'deviceLost' });
      },
    });
    this.#keyboard = new Keyboard({
      key: (action, code, modifiers) => this.#screen?.key(action, code, modifiers),
      text: (text) => this.#type(text),
    });
    await Promise.race([firstPicture, new Promise((_, reject) => setTimeout(() => reject(new UserError(504, 'noPicture', 'The phone did not send its screen. Unlock it and try again.')), 15_000).unref())]);
    await this.#readLog();
    if (url) await this.#openLink(url);
  }

  command(command: Command): void {
    const screen = this.#screen;
    if (!screen || this.#closing) return;
    switch (command.type) {
      case 'pointer':
        if (command.button === 'right') { if (command.action === 'down') screen.press(BUTTONS.back); return; }
        if (command.button === 'left' && (command.action !== 'move' || this.#touching)) screen.touch(command.action, command.x, command.y);
        if (command.action !== 'move') this.#touching = command.action === 'down';
        return;
      case 'wheel': return screen.scroll(command.x, command.y, command.dx / WHEEL_STEP_PX, -command.dy / WHEEL_STEP_PX);
      case 'key': return this.#keyboard?.key(command.action, command.key);
      case 'text': return this.#type(command.text);
      case 'button': return screen.press(BUTTONS[command.button]);
      case 'rotate': return this.#later(() => this.#rotate());
      case 'navigate': return this.#later(() => this.#openLink(command.url));
      case 'app': return this.#later(() => this.#appAction(command.action, command.appId));
      case 'location': return this.#later(() => this.#setLocation(command.latitude, command.longitude));
      case 'connection': return this.#later(() => this.#setConnection(command.speed));
    }
  }
  #touching = false;

  restartVideo(): void { this.#screen?.restartVideo(); }

  async screenshot(): Promise<Buffer> {
    const { stdout, code } = await this.#o.adb.shell(this.#o.serial, 'screencap -p');
    if (code !== 0 || stdout.length === 0) throw new UserError(500, 'screenshotFailed', 'The phone did not allow a screenshot. Some apps, such as banking apps, block them.');
    return stdout;
  }

  openDownload(): Promise<Readable> { return Promise.reject(new Error('Phones have no downloads list.')); }

  installApp(fileName: string, content: Readable): Promise<void> {
    const work = this.#queue.then(() => this.#install(fileName, content));
    this.#queue = work.catch(() => undefined);
    return work;
  }

  close(): Promise<void> {
    this.#closing ??= (async () => {
      clearInterval(this.#logTimer);
      this.#log?.destroy();
      if (this.#clipboardUsed) this.#screen?.setClipboard('', false);
      this.#screen?.close();
      for (const port of this.#forwarded) (await this.#o.adb.open(this.#o.serial, `reverse:killforward:tcp:${port}`).catch(() => null))?.destroy();
      if (!this.#o.disposable) await this.#guard?.finish();
      this.#proxy?.close();
      await this.#o.onClosed();
    })();
    return this.#closing;
  }

  #later(work: () => Promise<void>): void {
    this.#queue = this.#queue.then(async () => {
      if (!this.#closing) await work();
    }).catch((error: Error) => { if (!this.#closing) this.#notice('commandFailed', error.message.split('\n')[0]); });
  }

  #type(text: string): void {
    if (this.#screen?.text(text)) this.#clipboardUsed = true;
  }

  async #openLink(link: string): Promise<void> {
    const url = normalizeLink(link);
    if (!url) return this.#notice('linkBlocked');
    const { hostname, port, protocol } = new URL(url);
    // "localhost" on a phone means the phone, but testers mean the server on their computer.
    if (hostname === 'localhost' || hostname === '127.0.0.1') await this.#reach(Number(port) || (protocol === 'https:' ? 443 : 80));
    const answer = await this.#o.adb.text(this.#o.serial, `am start -a android.intent.action.VIEW -c android.intent.category.BROWSABLE -d ${quote(url)} 2>&1`);
    if (/^Error/m.test(answer)) this.#notice('navigationFailed', 'No app on this phone opens this address.');
  }

  async #reach(port: number): Promise<void> {
    if (this.#forwarded.has(port)) return;
    (await this.#o.adb.open(this.#o.serial, `reverse:forward:tcp:${port};tcp:${port}`)).destroy();
    this.#forwarded.add(port);
  }

  async #install(fileName: string, content: Readable): Promise<void> {
    const { adb, serial, apiLevel } = this.#o;
    if (!/\.apk$/i.test(fileName)) throw new UserError(400, 'notAnApp', 'Choose an .apk file. App bundles (.aab, .apks, .xapk) cannot be installed yet.');
    const file = `/data/local/tmp/browserharbor-${randomUUID()}.apk`;
    this.#guard!.deleteAtEnd(file);
    let news: Socket | undefined;
    try {
      await adb.push(serial, content, file);
      const packages = async () => new Set((await adb.text(serial, 'pm list packages')).split('\n').map((line) => line.trim().replace(/^package:/, '')));
      const before = await packages();
      // Ends by itself when Android has told its own parts about the new app. It starts before the app is installed,
      // because the clock of a phone that has just started is wrong and cannot be used to look back.
      news = await adb.open(serial, "exec:logcat -T 1 -m 1 -e 'Received broadcast: android.intent.action.PACKAGE_ADDED'");
      const known = once(news.on('error', () => undefined).resume(), 'close').catch(() => undefined);
      // Never replace an app that was on the phone before: its data could belong to the phone's owner.
      const install = (flags: string) => adb.shell(serial, `pm install ${flags} -t ${file} 2>&1`, INSTALL_MS).then((result) => result.stdout.toString().trim());
      let answer = await install(apiLevel >= 28 ? '-R' : '');
      const existing = /re-?install ([\w.]+) without/.exec(answer)?.[1];
      if (existing && !this.#apps.has(existing)) throw new UserError(409, 'appExists', `${existing} is already on this phone. BrowserHarbor does not replace it, so that its data is not lost. Remove it from the phone first.`);
      if (existing) answer = await install('-r -d');
      if (!/^Success/m.test(answer)) throw new UserError(422, 'installFailed', /Failed to parse|INVALID_APK|NOT_APK/.test(answer) ? 'This file is not a working Android app.' : `The phone refused this app. ${/(INSTALL_\w+[^\]\n]*)/.exec(answer)?.[1] ?? answer.split('\n')[0]}`);
      const id = existing ?? [...await packages()].find((name) => !before.has(name));
      if (!id) throw new UserError(500, 'installFailed', 'The app was installed, but it could not be found on the phone.');
      this.#guard!.removeAtEnd(id);
      const details = await adb.text(serial, `dumpsys package ${quote(id)}`);
      this.#apps.set(id, { id, name: fileName, version: /versionName=(\S+)/.exec(details)?.[1] ?? '', uid: appNumber(/(?:userId|appId)=(\d+)/.exec(details)?.[1] ?? '') });
      // Android tells its own parts about a new app a moment later, and then restarts the app if it is open already.
      // Taps and text would be lost in that moment, so the app is opened after Android has written that it knows about it.
      await Promise.race([known, delay(this.#o.disposable ? SETTLE_MS.virtual : SETTLE_MS.real, undefined, { ref: false })]);
      await delay(500);
      this.#showApps();
      await this.#appAction('open', id);
    } finally {
      news?.destroy();
      await adb.shell(serial, `rm -f ${file}`).catch(() => undefined);
    }
  }

  async #appAction(action: Extract<Command, { type: 'app' }>['action'], id: string): Promise<void> {
    const { adb, serial } = this.#o;
    // Only apps from this session, so nobody can clear or remove the phone owner's apps.
    if (!this.#apps.has(id)) return this.#notice('commandFailed', 'This app was not installed in this session.');
    const app = quote(id);
    if (action === 'open') {
      const activity = (await adb.shell(serial, `cmd package resolve-activity --brief -c android.intent.category.LAUNCHER ${app}`)).stdout.toString().trim().split('\n').at(-1)?.trim() ?? '';
      if (!activity.includes('/')) return this.#notice('commandFailed', 'This app has no screen that can be opened.');
      await adb.text(serial, `am start -n ${quote(activity)}`);
    }
    if (action === 'stop') await adb.text(serial, `am force-stop ${app}`);
    if (action === 'clear') await adb.text(serial, `pm clear ${app}`);
    if (action === 'remove') {
      await adb.text(serial, `pm uninstall ${app}`, INSTALL_MS);
      this.#guard!.alreadyRemoved(id);
      this.#apps.delete(id);
      this.#showApps();
    }
  }

  /** Turns the screen and keeps it there. Otherwise the phone turns back at once, because it is not really being held sideways. */
  async #rotate(): Promise<void> {
    const { adb, serial } = this.#o;
    this.#rotated = !this.#rotated;
    await adb.text(serial, `settings put system accelerometer_rotation 0; settings put system user_rotation ${this.#rotated ? 1 : 0}`);
  }
  #rotated = false;

  async #setLocation(latitude: number, longitude: number): Promise<void> {
    if (this.capabilities.location) await this.#o.adb.console(this.#o.serial, `geo fix ${longitude} ${latitude}`);
  }

  async #setConnection(speed: Extract<Command, { type: 'connection' }>['speed']): Promise<void> {
    const { adb, serial, output } = this.#o;
    if (!this.capabilities.connections.includes(speed)) return;
    this.#guard!.restoreConnection();
    this.#radios ??= (await adb.text(serial, 'settings get global wifi_on; settings get global mobile_data')).split('\n').flatMap((value, index) => (value.trim() === '0' ? [] : [['wifi', 'data'][index]!]));
    // Apps keep using connections that are already open, so the phone must lose its network for a moment.
    await adb.text(serial, `svc wifi disable; svc data disable; ${untilNetwork('gone')}`);
    if (this.#proxy) this.#proxy.speed = speed;
    if (speed === 'full' || speed === 'offline') await adb.text(serial, 'settings put global http_proxy :0');
    else {
      if (!this.#proxy) {
        this.#proxy = await SlowProxy.start(serial.startsWith('emulator-'));
        this.#proxy.speed = speed;
      }
      await this.#reach(this.#proxy.port);
      await adb.text(serial, `settings put global http_proxy 127.0.0.1:${this.#proxy.port}`);
    }
    if (speed !== 'offline') {
      await adb.text(serial, `${this.#radios.map((radio) => `svc ${radio} enable; `).join('')}${untilNetwork('back')}`);
    }
    output.event({ type: 'connection', speed });
  }

  #showApps(): void {
    this.#o.output.event({ type: 'apps', apps: [...this.#apps.values()].map(({ uid: _uid, ...app }) => app) });
  }

  /** Shows what the installed apps write to the phone's log. The rest of the log is not about the test. */
  async #readLog(): Promise<void> {
    const { adb, serial } = this.#o;
    const socket = await adb.open(serial, `exec:${LOGCAT_COMMAND}`);
    this.#log = socket;
    let skipped = false;
    this.#logTimer = setInterval(() => { this.#logBudget = LOG_LINES_PER_SECOND; skipped = false; }, 1000);
    this.#logTimer.unref();
    createInterface({ input: socket.pipe(new PassThrough()) }).on('line', (text) => {
      const line = parseLogLine(text);
      if (!line) return;
      const app = [...this.#apps.values()].find((item) => item.uid === appNumber(line.uid)
        || (line.tag === 'ActivityManager' && line.text.startsWith(`ANR in ${item.id}`)));
      if (!app) return;
      if (/^(FATAL EXCEPTION|ANR in )/.test(line.text)) this.#notice('appCrashed', app.name);
      if (this.#logBudget-- <= 0) {
        if (!skipped) this.#notice('logSkipped');
        skipped = true;
        return;
      }
      const entry: ConsoleEntry = { id: ++this.#logId, level: line.level, text: line.text, source: line.tag, time: line.time };
      this.#o.output.event({ type: 'console', entry });
    });
  }

  #notice(code: NoticeCode, detail?: string): void {
    this.#o.output.event({ type: 'notice', notice: detail ? { code, detail } : { code } });
  }
}

/** A command for the phone that waits, for at most ten seconds, until its network is gone or back. */
function untilNetwork(state: 'gone' | 'back'): string {
  return `n=0; while [ $n -lt 40 ] && ${state === 'gone' ? '! ' : ''}dumpsys connectivity | grep -q 'Active default network: none'; do n=$((n+1)); sleep 0.25; done`;
}

/** The log says "10181" or "u0_a181" for the same app, depending on the Android version. */
function appNumber(uid: string): string {
  const short = /^u\d+_a(\d+)$/.exec(uid)?.[1];
  return short ? String(10_000 + Number(short)) : uid;
}
