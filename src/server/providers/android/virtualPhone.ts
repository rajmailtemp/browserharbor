import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { availableParallelism, freemem, totalmem } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { UserError } from '../provider.ts';
import type { AdbClient } from './adb.ts';
import { installPackage } from '../packages.ts';
import { emulatorPackage, imagePackage } from './packages.ts';

const HOST_FILE = fileURLToPath(new URL('./emulatorHost.ts', import.meta.url));
const NAME = 'browserharbor-phone';
const SNAPSHOT = 'ready';
/** Away from the ports that Android Studio uses for its own emulators. */
const FIRST_PORT = 5600;
const LAST_PORT = 5680;
const BOOT_MS = 240_000;
/** A prepared phone is ready in seconds. One that takes this long hangs, and a new start is faster than waiting. */
const RESUME_MS = 60_000;
/** A phone that is saved while Android still finishes its first start would repeat that work in every session. */
const QUIET_MS = 10 * 60_000;
/** Tasks that want the processor at the same moment, on average over the last minute. */
const QUIET_LOAD = 1.5;
/** These work in the background, and no test needs them. */
const NOT_NEEDED = ['com.google.android.googlequicksearchbox', 'com.google.android.apps.wellbeing', 'com.google.android.apps.safetyhub', 'com.google.android.apps.photos', 'com.google.android.youtube', 'com.google.android.apps.youtube.music', 'com.google.android.healthconnect.controller', 'com.android.devicelockcontroller', 'com.google.android.projection.gearhead', 'com.google.android.adservices.api', 'com.google.android.ondevicepersonalization.services', 'com.google.android.federatedcompute', 'com.google.android.as', 'com.google.android.as.oss', 'com.google.android.apps.restore', 'com.google.android.feedback', 'com.google.android.printservice.recommendation', 'com.google.android.gms.supervision'];
/** Android normally makes these fast only after days of use. */
const MADE_FAST = ['com.android.systemui', 'com.google.android.apps.nexuslauncher', 'com.android.settings', 'com.android.chrome', 'com.google.android.inputmethod.latin', 'com.google.android.webview', 'com.google.android.trichromelibrary', 'com.google.android.gms', 'com.google.android.permissioncontroller', 'com.google.android.documentsui', 'com.google.android.providers.media.module', 'com.android.camera2'];
const HOME_MS = 90_000;
const GB = 1024 ** 3;
/** With 2 GB Android moves its own parts to the disk all the time, and then reports that apps do not respond. */
const PHONE_MEMORY = totalmem() >= 12 * GB ? 4 * GB : 2 * GB;
const NEEDED_MEMORY = PHONE_MEMORY + GB;
/** Changes when a prepared phone must be made again. */
const BUILD = 2;
/** Draws with the graphics card, or with the processor when there is no usable card. A saved phone only starts with the way it was saved with. */
type Graphics = 'host' | 'swiftshader_indirect';

export const ANDROID = { release: '16', api: 36 };

class NotStarted extends Error {}

export interface RunningPhone { serial: string; stop(): Promise<void> }

/** A phone that exists only on this computer. Every session starts from the same clean copy. */
export class VirtualPhones {
  readonly #dir: string;
  readonly #adb: AdbClient;
  readonly #running = new Map<string, RunningPhone>();
  readonly #ports = new Set<number>();

  constructor(dir: string, adb: AdbClient) {
    this.#dir = dir;
    this.#adb = adb;
  }

  static get supported(): boolean { return !!emulatorPackage && !!imagePackage; }
  static get downloadMb(): number { return Math.round(((emulatorPackage?.size ?? 0) + (imagePackage?.size ?? 0)) / 1e6); }

  get ready(): boolean { return this.#saved?.build === BUILD; }
  get #saved(): { build?: number; graphics?: Graphics } | null {
    try { return JSON.parse(readFileSync(this.#marker, 'utf8')) as { build?: number; graphics?: Graphics }; } catch { return null; }
  }
  owns(serial: string): boolean { return this.#running.has(serial) || this.#ports.has(Number(serial.replace('emulator-', ''))); }

  /** Downloads the emulator and Android, starts the phone once, and saves it as the clean copy. */
  async prepare(signal: AbortSignal, onProgress: (percent: number) => void): Promise<void> {
    if (!emulatorPackage || !imagePackage) throw new Error('There is no Android emulator for this kind of computer.');
    let done = 0;
    const total = emulatorPackage.size + imagePackage.size;
    const onBytes = (count: number) => { done += count; onProgress(Math.floor((done / total) * 85)); };
    if (existsSync(this.#emulator)) onBytes(emulatorPackage.size);
    else await installPackage(emulatorPackage, path.join(this.#sdk, 'emulator'), signal, onBytes);
    // Checked before the large download, because without it the phone would be far too slow to use.
    await this.#checkSpeed();
    if (existsSync(path.join(this.#image, 'system.img'))) onBytes(imagePackage.size);
    else await installPackage(imagePackage, this.#image, signal, onBytes);

    onProgress(90);
    await this.#createPhone();
    const fresh = ['-no-snapshot-load', '-no-snapshot-save'];
    let graphics: Graphics = 'host';
    const phone = await this.#launch(['-gpu', graphics, ...fresh], signal).catch(async (error: unknown) => {
      if (signal.aborted) throw error;
      graphics = 'swiftshader_indirect';
      await this.#createPhone();
      return this.#launch(['-gpu', graphics, ...fresh], signal);
    });
    try {
      // On a busy computer Android may report that one of its own parts does not respond. Such a message must not be in every copy.
      await this.#adb.text(phone.serial, 'settings put global hide_error_dialogs 1');
      await this.#adb.text(phone.serial, `for app in ${NOT_NEEDED.join(' ')}; do pm disable-user --user 0 $app; done >/dev/null 2>&1; true`, 120_000);
      for (const app of MADE_FAST) {
        signal.throwIfAborted();
        await this.#adb.shell(phone.serial, `cmd package compile -m speed -f ${app} 2>&1`, 300_000).catch(() => undefined);
      }
      onProgress(94);
      await this.#adb.text(phone.serial, 'echo "chrome --disable-fre --no-default-browser-check --no-first-run" > /data/local/tmp/chrome-command-line; am set-debug-app --persistent com.android.chrome; settings put global window_animation_scale 1; input keyevent 3');
      onProgress(97);
      await this.#homeShown(phone.serial, signal);
      await this.#quiet(phone.serial, signal);
      await this.#adb.text(phone.serial, 'settings delete global hide_error_dialogs');
      await this.#adb.console(phone.serial, `avd snapshot save ${SNAPSHOT}`);
      await writeFile(this.#marker, JSON.stringify({ android: ANDROID.release, build: BUILD, graphics }));
    } finally {
      await phone.stop();
    }
  }

  /** Waits until Android has finished its first start. On a very busy computer it is saved as it is after a while. */
  async #quiet(serial: string, signal: AbortSignal): Promise<void> {
    for (const deadline = Date.now() + QUIET_MS; Date.now() < deadline;) {
      await wait(5000, undefined, { signal });
      const load = parseFloat(await this.#adb.text(serial, 'cat /proc/loadavg').catch(() => ''));
      if (load < QUIET_LOAD) return;
    }
  }

  /** Waits until nothing covers the home screen. */
  async #homeShown(serial: string, signal?: AbortSignal): Promise<void> {
    const deadline = Date.now() + HOME_MS;
    for (;;) {
      const focus = await this.#adb.text(serial, 'dumpsys window | grep mCurrentFocus').catch(() => '');
      if (/launcher/i.test(focus)) return;
      if (Date.now() > deadline) throw new Error(`The virtual phone did not show its home screen. ${focus.trim()}`);
      await this.#adb.text(serial, 'am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null; input keyevent 3').catch(() => '');
      await wait(2000, undefined, { signal });
    }
  }

  async start(): Promise<RunningPhone> {
    // A phone without its memory would slow the whole computer down.
    if (freemem() < NEEDED_MEMORY) throw new UserError(503, 'notEnoughMemory', `A virtual phone needs about ${NEEDED_MEMORY / GB} GB of free memory. Close some programs or sessions and try again.`);
    const options = ['-gpu', this.#saved?.graphics ?? 'swiftshader_indirect', '-read-only', '-snapshot', SNAPSHOT, '-no-snapshot-save'];
    // Another program can take the port between our check and the start, and now and then an emulator hangs. So try once more.
    return this.#launch(options, undefined, RESUME_MS).catch((error: unknown) => { if (error instanceof NotStarted) return this.#launch(options); throw error; });
  }

  async close(): Promise<void> {
    await Promise.all([...this.#running.values()].map((phone) => phone.stop()));
  }

  get #sdk(): string { return path.join(this.#dir, 'sdk'); }
  get #avds(): string { return path.join(this.#dir, 'avd'); }
  get #marker(): string { return path.join(this.#avds, `${NAME}.avd`, 'browserharbor-ready.json'); }
  get #emulator(): string { return path.join(this.#sdk, 'emulator', process.platform === 'win32' ? 'emulator.exe' : 'emulator'); }
  get #image(): string { return path.join(this.#sdk, 'system-images', `android-${ANDROID.api}`, 'google_apis', imagePackage!.abi); }

  async #checkSpeed(): Promise<void> {
    const answer = await new Promise<{ ok: boolean; text: string }>((resolve) => execFile(this.#emulator, ['-accel-check'], { windowsHide: true, timeout: 30_000 }, (error, stdout, stderr) => resolve({ ok: !error, text: `${stdout}\n${stderr}` })));
    if (answer.ok) return;
    const help = process.platform === 'win32' ? 'Ask an administrator to turn on "Windows Hypervisor Platform" in Windows Features and restart.'
      : process.platform === 'linux' ? 'Turn on virtualization in the BIOS, and add your user to the "kvm" group.' : 'This computer does not allow it.';
    throw new Error(`Virtual phones need hardware virtualization. ${help}`);
  }

  async #createPhone(): Promise<void> {
    const folder = path.join(this.#avds, `${NAME}.avd`);
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    await mkdir(folder, { recursive: true });
    // The emulator accepts an SDK folder only if these two exist, even when they are empty.
    for (const part of ['platforms', 'platform-tools']) await mkdir(path.join(this.#sdk, part), { recursive: true });
    await writeFile(path.join(this.#avds, `${NAME}.ini`), `avd.ini.encoding=UTF-8\npath=${folder}\ntarget=android-${ANDROID.api}\n`);
    const settings = {
      AvdId: NAME, 'avd.ini.displayname': 'BrowserHarbor phone', 'avd.ini.encoding': 'UTF-8', target: `android-${ANDROID.api}`,
      'image.sysdir.1': path.relative(this.#sdk, this.#image) + path.sep, 'tag.id': 'google_apis', 'abi.type': imagePackage!.abi,
      'PlayStore.enabled': 'false', 'disk.dataPartition.size': '4G',
      'hw.cpu.arch': process.arch === 'arm64' ? 'arm64' : 'x86_64', 'hw.cpu.ncore': Math.min(4, availableParallelism()), 'hw.ramSize': PHONE_MEMORY / 1024 ** 2,
      'hw.lcd.width': 1080, 'hw.lcd.height': 2400, 'hw.lcd.density': 420, 'hw.gpu.enabled': 'yes', 'hw.gpu.mode': 'auto',
      'hw.keyboard': 'yes', 'hw.mainKeys': 'no', 'hw.gps': 'yes', 'hw.battery': 'yes', 'hw.accelerometer': 'yes', 'hw.sensors.orientation': 'yes',
      'hw.audioInput': 'no', 'hw.camera.back': 'emulated', 'hw.camera.front': 'emulated',
    };
    await writeFile(path.join(folder, 'config.ini'), Object.entries(settings).map(([key, value]) => `${key}=${value}\n`).join(''));
  }

  async #launch(options: string[], signal?: AbortSignal, bootMs = BOOT_MS): Promise<RunningPhone> {
    const port = await this.#freePort();
    const serial = `emulator-${port}`;
    const log = path.join(this.#dir, `emulator-${port}.log`);
    const args = ['-avd', NAME, '-port', String(port), '-no-window', '-no-audio', '-no-boot-anim', '-no-metrics', ...options];
    const env = { ...process.env, ANDROID_HOME: this.#sdk, ANDROID_SDK_ROOT: this.#sdk, ANDROID_AVD_HOME: this.#avds, ANDROID_ADB_SERVER_PORT: String(this.#adb.port) };
    // Detached, because Windows ends ordinary child programs together with their parent. This one has to outlive a crash.
    const host = spawn(process.execPath, [HOST_FILE, JSON.stringify({ file: this.#emulator, args, port, log })], { stdio: ['pipe', 'ignore', 'ignore'], env, windowsHide: true, detached: true });
    host.stdin.on('error', () => undefined);
    const ended = new Promise<void>((resolve) => { host.on('exit', () => resolve()); host.on('error', () => resolve()); });
    let stopping: Promise<void> | undefined;
    const phone: RunningPhone = {
      serial,
      stop: () => stopping ??= (async () => {
        host.stdin.end();
        await ended;
        this.#running.delete(serial);
        this.#ports.delete(port);
        await rm(log, { force: true }).catch(() => undefined);
      })(),
    };
    this.#running.set(serial, phone);
    try {
      await this.#booted(serial, host, bootMs, signal);
      return phone;
    } catch (error) {
      const lines = (await readFile(log, 'utf8').catch(() => '')).split('\n').map((line) => line.trim()).filter(Boolean);
      // Without a marked error, the last line often tells it, for example that a system library is missing.
      const reason = (lines.findLast((line) => /^(ERROR|FATAL)/.test(line)) ?? lines.at(-1))?.replace(/^\w+\s*\|\s*/, '');
      await phone.stop();
      if (!reason) throw error;
      throw error instanceof NotStarted ? new NotStarted(`${error.message} ${reason}`) : new Error(reason, { cause: error });
    }
  }

  async #booted(serial: string, host: ChildProcess, bootMs: number, signal?: AbortSignal): Promise<void> {
    const deadline = Date.now() + bootMs;
    while (Date.now() < deadline) {
      signal?.throwIfAborted();
      if (host.exitCode !== null) throw new NotStarted('The virtual phone stopped while it was starting.');
      if ((await this.#adb.text(serial, 'getprop sys.boot_completed', 3000).catch(() => '')) === '1') return;
      await wait(200);
    }
    throw new NotStarted('The virtual phone took too long to start.');
  }

  /** An emulator uses its port and the next one. */
  async #freePort(): Promise<number> {
    for (let port = FIRST_PORT; port <= LAST_PORT; port += 2) {
      if (this.#ports.has(port)) continue;
      this.#ports.add(port);
      if (await isFree(port) && await isFree(port + 1)) return port;
      this.#ports.delete(port);
    }
    throw new Error('There is no free port for another virtual phone.');
  }
}

function isFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, '127.0.0.1', () => server.close(() => resolve(true)));
  });
}
