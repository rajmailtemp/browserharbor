import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Preset } from '../../../shared/protocol.ts';
import { mac, simctl } from './mac.ts';
import { Wda, WDA_VERSION } from './wda.ts';

const OLDEST_IOS = 17;
const PREFIX = 'BrowserHarbor';
const BOOT_MS = 300_000;
const LIST_MS = 60_000;

interface DeviceType { identifier: string; name: string; bundlePath: string; productFamily?: string }
interface Runtime { identifier: string; version: string; platform?: string; name: string; isAvailable: boolean; supportedDeviceTypes: DeviceType[] }
interface Device { udid: string; name: string; state: string; isAvailable?: boolean }

export interface IosVersion { runtime: string; version: string; models: (Preset & { type: string })[] }

/** Makes, starts and removes simulators. The tester's own simulators are never touched. */
export class Simulators {
  readonly #sizes = new Map<string, { width: number; height: number } | null>();
  /** Work on the same prepared simulator must not overlap. */
  readonly #preparing = new Map<string, Promise<string>>();
  readonly #wdaApp: string;
  #versions: IosVersion[] = [];
  #listedAt = 0;
  #listing?: Promise<IosVersion[]> | undefined;

  constructor(wdaApp: string) { this.#wdaApp = wdaApp; }

  /** iOS versions on this Mac, newest first, with the models that can run them. */
  versions(): Promise<IosVersion[]> {
    if (Date.now() - this.#listedAt < LIST_MS) return Promise.resolve(this.#versions);
    this.#listing ??= (async () => {
      const { runtimes } = JSON.parse(await simctl(['list', '-j', 'runtimes'])) as { runtimes: Runtime[] };
      const usable = runtimes.filter((item) => item.isAvailable && item.name.startsWith('iOS') && Number.parseInt(item.version, 10) >= OLDEST_IOS);
      const found = await Promise.all(usable.map(async (item) => ({ runtime: item.identifier, version: item.version, models: await this.#models(item.supportedDeviceTypes) })));
      this.#versions = found.filter((item) => item.models.length > 0).sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }));
      // A Mac that has just started may not know its simulators yet, so an empty list is asked for again.
      if (this.#versions.length > 0) this.#listedAt = Date.now();
      return this.#versions;
    })().finally(() => { this.#listing = undefined; });
    return this.#listing;
  }

  /** Starts a fresh simulator that is removed again by `stop`, or by itself if this program dies. */
  async start(runtime: string, type: string, label: string, ports: { control: number; pictures: number }): Promise<{ udid: string; wda: Wda; stop: () => Promise<void> }> {
    const base = await this.#prepared(runtime, type, label);
    const udid = (await simctl(['clone', base, `${PREFIX} session ${randomUUID().slice(0, 8)}`], BOOT_MS)).trim();
    const guard = removeAtEnd(udid);
    let stopping: Promise<void> | undefined;
    const stop = () => stopping ??= new Promise<void>((resolve) => { guard.once('exit', () => resolve()); guard.stdin!.end(); });
    try {
      await boot(udid);
      return { udid, wda: await Wda.start(udid, ports), stop };
    } catch (error) {
      await stop();
      throw error;
    }
  }

  /**
   * A simulator that has started once, with the control program installed. Copies of it start much
   * faster than a new one, and every session gets its own copy, so nothing is left from earlier sessions.
   */
  #prepared(runtime: string, type: string, label: string): Promise<string> {
    const name = `${PREFIX} base ${label} ${runtime.split('.').at(-1)} WDA-${WDA_VERSION}`;
    const running = this.#preparing.get(name);
    if (running) return running;
    const work = (async () => {
      const { devices } = JSON.parse(await simctl(['list', '-j', 'devices'])) as { devices: Record<string, Device[]> };
      const ready = (devices[runtime] ?? []).find((item) => item.name === name && item.isAvailable !== false);
      if (ready) {
        if (ready.state !== 'Shutdown') await simctl(['shutdown', ready.udid]).catch(() => undefined);
        return ready.udid;
      }
      const udid = (await simctl(['create', `${PREFIX} unfinished`, type, runtime])).trim();
      try {
        await boot(udid);
        await simctl(['install', udid, this.#wdaApp], BOOT_MS);
        await simctl(['shutdown', udid], BOOT_MS);
        await simctl(['rename', udid, name]);
        return udid;
      } catch (error) {
        await simctl(['delete', udid]).catch(() => undefined);
        throw error;
      }
    })();
    this.#preparing.set(name, work);
    work.catch(() => undefined).finally(() => this.#preparing.delete(name));
    return work;
  }

  async #models(types: DeviceType[]): Promise<IosVersion['models']> {
    const models = await Promise.all(types.filter((type) => /^(iPhone|iPad)/.test(type.name)).map(async (type) => {
      const size = await this.#size(type);
      return size && { id: type.identifier.split('.').at(-1)!, type: type.identifier, label: type.name, ...size, touch: true };
    }));
    return models.filter((model) => !!model).sort((a, b) => rank(b.label) - rank(a.label));
  }

  /** The screen size in points, from Apple's description of the model. */
  async #size({ identifier, bundlePath }: DeviceType): Promise<{ width: number; height: number } | null> {
    if (this.#sizes.has(identifier)) return this.#sizes.get(identifier)!;
    const file = path.join(bundlePath, 'Contents', 'Resources', 'profile.plist');
    const read = async (key: string) => Number(await mac('plutil', ['-extract', key, 'raw', '-o', '-', file]));
    const size = await Promise.all([read('mainScreenWidth'), read('mainScreenHeight'), read('mainScreenScale')])
      .then(([width, height, scale]) => (width && height && scale ? { width: Math.round(width / scale), height: Math.round(height / scale) } : null), () => null);
    this.#sizes.set(identifier, size);
    return size;
  }
}

/** A busy Mac sometimes fails to start a simulator and manages it the second time. */
async function boot(udid: string): Promise<void> {
  const start = () => simctl(['bootstatus', udid, '-b'], BOOT_MS);
  await start().catch(async () => {
    await simctl(['shutdown', udid]).catch(() => undefined);
    await start();
  });
}

/** Plain iPhones first, newest first, then their larger and smaller versions, then iPads. */
export function rank(name: string): number {
  const number = Number(/^iPhone (\d+)/.exec(name)?.[1] ?? 0);
  if (/^iPhone \d+$/.test(name)) return 1000 + number;
  return name.startsWith('iPhone') ? 500 + number : 0;
}

/** Waits until its input closes, which also happens when this program is killed, and then removes the simulator. */
function removeAtEnd(udid: string): ChildProcess {
  if (!/^[\dA-F-]{36}$/i.test(udid)) throw new Error('The simulator has no valid number.');
  const script = 'cat > /dev/null; xcrun simctl shutdown "$1"; xcrun simctl delete "$1"';
  return spawn('sh', ['-c', script, 'sh', udid], { stdio: ['pipe', 'ignore', 'ignore'], detached: true });
}
