import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { Capabilities, InstallJob, Installable, InstallRequest, Preset, Target } from '../../../shared/protocol.ts';
import type { ProviderSession, SessionOutput, SessionProvider, StartOptions } from '../provider.ts';
import { UserError } from '../provider.ts';
import { LocalBrowsers } from './browsers.ts';
import { contextOptions, presetsFor } from './presets.ts';
import { LocalSession } from './session.ts';

const DESKTOP: Capabilities = { pointer: 'mouse', keyboard: true, url: true, history: true, tabs: true, resize: true, rotate: false, console: true, network: true, appTypes: [], buttons: [], location: false, connections: [] };

export interface LocalProviderOptions { browsersDir: string; frameQuality: number; browserSandbox: boolean }

/** Runs browsers on this computer with Playwright. Nothing outside this folder knows about Playwright. */
export class LocalProvider implements SessionProvider {
  readonly id = 'local';
  readonly #playwright: typeof import('playwright');
  readonly #browsers: LocalBrowsers;
  readonly #options: LocalProviderOptions;
  /** Marks the browsers of this program. */
  readonly #mark = `--browserharbor=${randomUUID()}`;
  #guard?: ChildProcess;

  private constructor(playwright: typeof import('playwright'), options: LocalProviderOptions) {
    this.#playwright = playwright;
    this.#options = options;
    this.#browsers = new LocalBrowsers(playwright, options.browsersDir);
  }

  static async create(options: LocalProviderOptions): Promise<LocalProvider> {
    // Playwright reads this once, while it is being loaded.
    process.env.PLAYWRIGHT_BROWSERS_PATH = options.browsersDir;
    return new LocalProvider(await import('playwright'), options);
  }

  async targets(): Promise<Target[]> {
    return (await this.#browsers.list()).map((browser) => ({
      id: browser.id, engine: browser.engine, name: browser.name, version: browser.version,
      ...(browser.note ? { note: browser.note } : {}),
      presets: presetsFor(browser.family, this.#playwright.devices), capabilities: DESKTOP,
    }));
  }

  installable(): Installable[] { return this.#browsers.installable(); }
  installs(): InstallJob[] { return this.#browsers.jobs(); }
  install(request: InstallRequest): InstallJob { return this.#browsers.install(request); }
  async close(): Promise<void> {
    this.#browsers.close();
    this.#guard?.stdin?.end();
  }

  async start(options: StartOptions, output: SessionOutput): Promise<ProviderSession> {
    const target = (await this.#browsers.list()).find((item) => item.id === options.targetId);
    if (!target) throw new UserError(404, 'unknownTarget', 'This browser is not available on this computer.');
    const preset = choosePreset(presetsFor(target.family, this.#playwright.devices), options);

    if (target.family === 'chromium' && process.platform !== 'win32') this.#guard ??= closeAtEnd(this.#mark);
    const browser = await this.#playwright[target.family].launch({
      headless: true,
      handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false,
      timeout: 45_000,
      ...(target.family === 'chromium' ? { chromiumSandbox: this.#options.browserSandbox, args: [this.#mark] } : {}),
      ...(target.channel ? { channel: target.channel } : {}),
      ...(target.executablePath ? { executablePath: target.executablePath } : {}),
    });
    try {
      const context = await browser.newContext(contextOptions(preset, browser.version(), this.#playwright.devices));
      const session = new LocalSession({
        browser, context, family: target.family, preset, output, frameQuality: this.#options.frameQuality,
        capabilities: preset.touch ? { ...DESKTOP, pointer: 'touch', resize: false, rotate: true } : DESKTOP,
      });
      await session.start(options.url);
      return session;
    } catch (error) {
      await browser.close().catch(() => undefined);
      throw error;
    }
  }
}

/**
 * Chrome and Edge on a Mac keep running when this program is killed. This waits until its input closes,
 * which also happens then, and closes the marked browsers that are still there.
 */
function closeAtEnd(mark: string): ChildProcess {
  const guard = spawn('sh', ['-c', 'cat > /dev/null; sleep 2; pkill -KILL -f -- "$1"', 'sh', mark], { stdio: ['pipe', 'ignore', 'ignore'], detached: true });
  guard.on('error', () => undefined);
  guard.stdin.on('error', () => undefined);
  guard.unref();
  return guard;
}

function choosePreset(presets: Preset[], options: StartOptions): Preset {
  if (options.width && options.height) return { id: 'custom', label: 'Custom size', width: options.width, height: options.height, touch: false };
  const preset = options.presetId ? presets.find((item) => item.id === options.presetId) : presets[0];
  if (!preset) throw new UserError(400, 'unknownPreset', 'This screen size is not available for the chosen browser.');
  return preset;
}
