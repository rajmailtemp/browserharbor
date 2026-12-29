import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import type { Capabilities, InstallJob, Installable, InstallRequest, Target, WaitingDevice } from '../../../shared/protocol.ts';
import { installPackage } from '../packages.ts';
import { UserError, type ProviderSession, type SessionOutput, type SessionProvider, type StartOptions } from '../provider.ts';
import { simctl } from './mac.ts';
import { IosSession } from './session.ts';
import { Simulators } from './simulators.ts';
import { WDA_APP, WDA_VERSION, wdaPackage } from './wda.ts';

const NAME = 'iPhone and iPad simulators';
const XCODE_RETRY_MS = 30_000;

const IPHONE: Capabilities = {
  pointer: 'touch', keyboard: true, url: true, history: false, tabs: false, resize: false, rotate: true, console: true, network: false,
  appTypes: ['.zip', '.tar.gz', '.tgz', '.ipa'], buttons: ['home', 'power'], location: true, connections: [],
};

/** Runs sessions on Apple's iPhone and iPad simulators. Apple allows these on Macs only. */
export class IosProvider implements SessionProvider {
  readonly id = 'ios';
  static readonly supported = process.platform === 'darwin' && !!wdaPackage;
  readonly #wdaApp: string;
  readonly #simulators: Simulators;
  readonly #abort = new AbortController();
  readonly #open = new Set<IosSession>();
  #job: InstallJob | null = null;
  #xcode: Promise<boolean> | undefined;

  constructor({ iosDir }: { iosDir: string }) {
    this.#wdaApp = path.join(iosDir, `wda-${WDA_VERSION}`, WDA_APP);
    this.#simulators = new Simulators(this.#wdaApp);
  }

  async targets(): Promise<Target[]> {
    if (!existsSync(this.#wdaApp) || !(await this.#hasXcode())) return [];
    const versions = await this.#simulators.versions().catch(() => []);
    return versions.map(({ runtime, version, models }) => ({
      id: runtime, engine: 'phone', name: `iOS ${version} simulator`, version, note: 'simulator', capabilities: IPHONE,
      presets: models.map(({ type: _type, ...preset }) => preset),
    }));
  }

  async waiting(): Promise<WaitingDevice[]> {
    return IosProvider.supported && !(await this.#hasXcode()) ? [{ name: NAME, reason: 'noXcode' }] : [];
  }

  installable(): Installable[] {
    return !IosProvider.supported || existsSync(this.#wdaApp) ? [] : [{ engine: 'iosTools', name: `Support for ${NAME}`, versioned: false, sizeMb: Math.round(wdaPackage!.size / 1e6) }];
  }
  installs(): InstallJob[] { return this.#job ? [this.#job] : []; }

  install(_request: InstallRequest): InstallJob {
    const item = this.installable()[0];
    if (!item) throw new UserError(400, 'notSupported', 'This is already here, or it is not available for this computer.');
    if (this.#job?.state === 'running') return this.#job;
    const job: InstallJob = { id: randomUUID(), label: item.name, state: 'running', percent: 0 };
    this.#job = job;
    let done = 0;
    installPackage(wdaPackage!, this.#wdaApp, this.#abort.signal, (count) => { done += count; job.percent = Math.floor((done / wdaPackage!.size) * 99); }).then(
      () => { job.state = 'done'; job.percent = 100; },
      (error: Error) => { job.state = 'failed'; job.error = error.message.split('\n')[0] ?? 'Unknown error'; },
    );
    return job;
  }

  async start(options: StartOptions, output: SessionOutput): Promise<ProviderSession> {
    const version = (await this.#simulators.versions()).find((item) => item.runtime === options.targetId);
    const model = version?.models.find((item) => item.id === options.presetId) ?? version?.models[0];
    if (!version || !model) throw new UserError(404, 'unknownTarget', 'This simulator is no longer available.');
    const [control, pictures] = await freePorts();
    const { udid, wda, stop } = await this.#simulators.start(version.runtime, model.type, model.label, { control, pictures });
    const session: IosSession = new IosSession({
      udid, wda, picturesPort: pictures, capabilities: IPHONE, presetLabel: model.label, output,
      onClosed: async () => { await stop(); this.#open.delete(session); },
    });
    this.#open.add(session);
    try {
      await session.start(options.url);
      return session;
    } catch (error) {
      await session.close();
      throw error;
    }
  }

  async close(): Promise<void> {
    this.#abort.abort();
    await Promise.all([...this.#open].map((session) => session.close()));
  }

  #hasXcode(): Promise<boolean> {
    if (!IosProvider.supported) return Promise.resolve(false);
    this.#xcode ??= simctl(['help']).then(() => true, () => {
      setTimeout(() => { this.#xcode = undefined; }, XCODE_RETRY_MS).unref();
      return false;
    });
    return this.#xcode;
  }
}

/** Two free port numbers. Both are held until both are known, so they differ. */
async function freePorts(): Promise<[number, number]> {
  const servers = await Promise.all([1, 2].map(() => new Promise<ReturnType<typeof createServer>>((resolve, reject) => {
    const server = createServer().once('error', reject).listen(0, '127.0.0.1', () => resolve(server));
  })));
  const ports = servers.map((server) => (server.address() as { port: number }).port);
  await Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve))));
  return ports as [number, number];
}
