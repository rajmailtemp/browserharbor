import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import type { Capabilities, ConnectedPhone, ConnectPhone, InstallJob, Installable, InstallRequest, Preset, Target, WaitingDevice } from '../../../shared/protocol.ts';
import { UserError, type ProviderSession, type SessionOutput, type SessionProvider, type StartOptions } from '../provider.ts';
import { AdbClient, type AdbDevice } from './adb.ts';
import { MODELS, presetOf } from './models.ts';
import { installPackage } from '../packages.ts';
import { TERMS, toolsPackage } from './packages.ts';
import { AndroidSession } from './session.ts';
import { ANDROID, VirtualPhones, type RunningPhone } from './virtualPhone.ts';

const VIRTUAL = 'virtual-phone';
const VIRTUAL_NAME = `Android ${ANDROID.release} virtual phone`;
/** Android 7. Older versions lack commands that the clean-up needs. */
const OLDEST_API = 24;
const RETRY_MS = 10_000;
const ADB_PORT = 5037;

const PHONE: Capabilities = {
  pointer: 'touch', keyboard: true, url: true, history: false, tabs: false, resize: false, rotate: true, console: true, network: false,
  appTypes: ['.apk'], buttons: ['back', 'home', 'recents', 'volumeDown', 'volumeUp', 'power'], location: false, connections: [],
};
const ALL_SPEEDS: Capabilities['connections'] = ['full', '4g', '3g', '2g', 'offline'];

interface Device { serial: string; name: string; release: string; api: number; screen: Preset }

/** How long a phone may take to connect by itself after it was paired. */
const PAIRED_MS = 6000;

export interface AndroidProviderOptions { androidDir: string; adbPath?: string | undefined }

/** Runs sessions on connected Android phones, on emulators, and on a virtual phone of its own. */
export class AndroidProvider implements SessionProvider {
  readonly id = 'android';
  readonly #options: AndroidProviderOptions;
  readonly #adb = new AdbClient(Number(process.env.ANDROID_ADB_SERVER_PORT) || ADB_PORT);
  readonly #phones: VirtualPhones;
  readonly #known = new Map<string, Device>();
  readonly #busy = new Set<string>();
  readonly #jobs = new Map<Installable['engine'], InstallJob>();
  readonly #abort = new AbortController();
  #ownServer = false;
  #starting?: Promise<boolean> | undefined;
  #failedAt = 0;

  constructor(options: AndroidProviderOptions) {
    this.#options = options;
    this.#phones = new VirtualPhones(options.androidDir, this.#adb);
  }

  async targets(): Promise<Target[]> {
    const found: Target[] = [];
    if (this.#phones.ready && this.#findAdb()) {
      found.push({
        id: VIRTUAL, engine: 'phone', name: VIRTUAL_NAME, version: ANDROID.release, note: 'virtualPhone',
        presets: MODELS.map(presetOf), capabilities: { ...PHONE, location: true, connections: ALL_SPEEDS },
      });
    }
    const devices = (await this.#devices()).filter((device) => device.state === 'device');
    for (const device of await Promise.all(devices.map((item) => this.#describe(item)))) {
      if (!device || device.api < OLDEST_API) continue;
      const emulator = isEmulator(device.serial);
      found.push({
        id: `android:${device.serial}`, engine: 'phone', name: device.name, version: device.release, note: emulator ? 'emulator' : 'realPhone',
        busy: this.#busy.has(device.serial), presets: [device.screen], capabilities: capabilitiesOf(device.serial),
      });
    }
    return found;
  }

  async waiting(): Promise<WaitingDevice[]> {
    return (await this.#devices()).filter((device) => device.state !== 'device' && !isEmulator(device.serial)).map((device) => ({
      name: device.model || device.serial, reason: device.state === 'unauthorized' || device.state === 'authorizing' ? 'unauthorized' : 'offline',
    }));
  }

  async connectPhone({ address, code }: ConnectPhone): Promise<ConnectedPhone> {
    if (!this.#findAdb()) throw new UserError(503, 'adbMissing', 'First download "Support for Android phones" above.');
    if (!(await this.#ready())) throw new UserError(503, 'adbMissing', 'adb, the Android connection service, is not running.');
    const others = new Set((await this.#devices()).map((device) => device.serial));
    if (!code) {
      const answer = await this.#adb.connect(address).catch((error: Error) => error.message);
      if (!/^(already )?connected to/i.test(answer)) throw new UserError(502, 'notConnected', 'The phone did not answer. Check that it is in the same Wi-Fi, that Wireless debugging is on, and that the address is the one it shows now.');
      return { state: 'connected' };
    }
    const answer = await this.#adb.pair(address, code).catch((error: Error) => error.message);
    if (!/^successfully paired/i.test(answer)) throw new UserError(502, 'notPaired', 'The phone did not accept the code. It changes every time, so open "Pair device with pairing code" again and type both numbers it shows now.');
    // Most networks let the phone announce itself, and it is then connected without another step.
    for (const deadline = Date.now() + PAIRED_MS; Date.now() < deadline;) {
      if ((await this.#devices()).some((device) => device.state === 'device' && !others.has(device.serial))) return { state: 'connected' };
      await wait(500);
    }
    return { state: 'paired' };
  }

  installable(): Installable[] {
    const options: Installable[] = [];
    if (!this.#findAdb() && toolsPackage) options.push({ engine: 'androidTools', name: 'Support for Android phones', versioned: false, sizeMb: Math.round(toolsPackage.size / 1e6), terms: TERMS });
    if (!this.#phones.ready && VirtualPhones.supported) options.push({ engine: 'virtualPhone', name: VIRTUAL_NAME, versioned: false, sizeMb: VirtualPhones.downloadMb, terms: TERMS });
    return options;
  }

  installs(): InstallJob[] { return [...this.#jobs.values()]; }

  install({ engine }: InstallRequest): InstallJob {
    const label = this.installable().find((item) => item.engine === engine)?.name;
    if (!label) throw new UserError(400, 'notSupported', 'This is already here, or it is not available for this computer.');
    const current = this.#jobs.get(engine);
    if (current?.state === 'running') return current;
    const job: InstallJob = { id: randomUUID(), label, state: 'running', percent: 0 };
    this.#jobs.set(engine, job);
    const work = async () => {
      let done = 0;
      if (!this.#findAdb()) await this.#installTools((count) => { done += count; if (engine === 'androidTools') job.percent = Math.floor((done / toolsPackage!.size) * 95); });
      if (!(await this.#ready())) throw new Error('adb, the Android connection service, did not start.');
      if (engine === 'virtualPhone') await this.#phones.prepare(this.#abort.signal, (percent) => { job.percent = percent; });
    };
    work().then(
      () => { job.state = 'done'; job.percent = 100; },
      (error: Error) => { job.state = 'failed'; job.error = error.message.split('\n')[0] ?? 'Unknown error'; },
    );
    return job;
  }

  async start(options: StartOptions, output: SessionOutput): Promise<ProviderSession> {
    if (!(await this.#ready())) throw new UserError(503, 'adbMissing', 'adb, the Android connection service, is not running.');
    if (options.targetId === VIRTUAL) {
      const model = options.presetId ? MODELS.find((item) => item.id === options.presetId) : MODELS[0]!;
      if (!model) throw new UserError(400, 'unknownPreset', 'This phone model is not available.');
      const phone = await this.#phones.start();
      try {
        if (model !== MODELS[0]) await this.#adb.text(phone.serial, `wm size ${model.width}x${model.height}; wm density ${model.density}`);
      } catch (error) {
        await phone.stop();
        throw error;
      }
      return this.#open(phone.serial, ANDROID.api, options, output, model.label, phone);
    }
    const serial = options.targetId.replace(/^android:/, '');
    const device = this.#known.get(serial);
    if (!device) throw new UserError(404, 'unknownTarget', 'This phone is no longer connected.');
    if (this.#busy.has(serial)) throw new UserError(409, 'busy', `${device.name} is being used in another session.`);
    return this.#open(serial, device.api, options, output, device.screen.label);
  }

  async close(): Promise<void> {
    this.#abort.abort();
    await this.#phones.close();
    const adb = this.#findAdb();
    // Leave the service alone if another program, such as Android Studio, had started it.
    if (this.#ownServer && adb) await runQuietly(adb, ['-P', String(this.#adb.port), 'kill-server']);
  }

  async #open(serial: string, apiLevel: number, options: StartOptions, output: SessionOutput, presetLabel: string, phone?: RunningPhone): Promise<ProviderSession> {
    this.#busy.add(serial);
    const session = new AndroidSession({
      adb: this.#adb, serial, apiLevel, capabilities: capabilitiesOf(serial), presetLabel, output,
      disposable: !!phone,
      onClosed: async () => {
        await phone?.stop();
        this.#busy.delete(serial);
      },
    });
    try {
      await session.start(options.url);
      return session;
    } catch (error) {
      await session.close();
      throw error;
    }
  }

  async #devices(): Promise<AdbDevice[]> {
    if (!(await this.#ready())) return [];
    return (await this.#adb.devices().catch(() => [])).filter((device) => !this.#phones.owns(device.serial));
  }

  async #describe({ serial, model }: AdbDevice): Promise<Device | null> {
    const known = this.#known.get(serial);
    if (known) return known;
    const answer = await this.#adb.text(serial, 'getprop sys.boot_completed; getprop ro.product.manufacturer; getprop ro.product.model; getprop ro.build.version.release; getprop ro.build.version.sdk; wm size | tail -1; wm density | tail -1').catch(() => '');
    const [booted, maker = '', name = '', release = '', api = '', size = '', density = ''] = answer.split('\n').map((line) => line.trim());
    if (booted !== '1') return null;
    const [, width = '1080', height = '1920'] = /(\d+)x(\d+)/.exec(size) ?? [];
    const title = isEmulator(serial) ? 'Android emulator' : name.toLowerCase().startsWith(maker.toLowerCase()) ? name : `${maker.charAt(0).toUpperCase()}${maker.slice(1)} ${name}`;
    const device: Device = { serial, name: title.trim() || model || serial, release, api: Number(api), screen: { id: 'screen', label: 'Phone screen', width: Number(width), height: Number(height), scale: (Number(/(\d+)\s*$/.exec(density)?.[1]) || 420) / 160, touch: true } };
    this.#known.set(serial, device);
    return device;
  }

  /** Makes sure the adb service runs. The dashboard asks every two seconds, so failures are not repeated at once. */
  #ready(): Promise<boolean> {
    this.#starting ??= (async () => {
      if (await this.#adb.running()) return true;
      const file = this.#findAdb();
      if (!file || Date.now() - this.#failedAt < RETRY_MS) return false;
      await runQuietly(file, ['-P', String(this.#adb.port), 'start-server']);
      this.#ownServer = await this.#adb.running();
      if (!this.#ownServer) this.#failedAt = Date.now();
      return this.#ownServer;
    })().finally(() => { this.#starting = undefined; });
    return this.#starting;
  }

  async #installTools(onBytes: (count: number) => void): Promise<void> {
    if (!toolsPackage) throw new Error('Google publishes no Android tools for this kind of computer.');
    await installPackage(toolsPackage, path.join(this.#options.androidDir, 'sdk', 'platform-tools'), this.#abort.signal, onBytes);
    this.#failedAt = 0;
  }

  /** An adb that is already installed is preferred: two different versions would keep stopping each other's service. */
  #findAdb(): string | undefined {
    const name = process.platform === 'win32' ? 'adb.exe' : 'adb';
    const { ANDROID_HOME, ANDROID_SDK_ROOT, LOCALAPPDATA, PATH = '' } = process.env;
    const sdks = [ANDROID_HOME, ANDROID_SDK_ROOT, LOCALAPPDATA && path.join(LOCALAPPDATA, 'Android', 'Sdk'), path.join(homedir(), 'Library', 'Android', 'sdk'), path.join(homedir(), 'Android', 'Sdk'), path.join(this.#options.androidDir, 'sdk')];
    const files = [this.#options.adbPath, ...sdks.map((sdk) => sdk && path.join(sdk, 'platform-tools', name)), ...PATH.split(path.delimiter).map((folder) => folder && path.join(folder, name))];
    return files.find((file): file is string => !!file && existsSync(file));
  }
}

function isEmulator(serial: string): boolean { return serial.startsWith('emulator-'); }

function capabilitiesOf(serial: string): Capabilities {
  // Switching off the network would cut the connection to a phone that is connected through it.
  const byNetwork = /[:.]/.test(serial);
  return { ...PHONE, location: isEmulator(serial), connections: byNetwork ? [] : ALL_SPEEDS };
}

function runQuietly(file: string, args: string[]): Promise<void> {
  return new Promise((resolve) => {
    // The service keeps the output open for as long as it runs, so nobody may wait for that output.
    const child = spawn(file, args, { stdio: 'ignore', windowsHide: true });
    child.on('error', () => resolve());
    child.on('exit', () => resolve());
  });
}
