import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import { Browser, canDownload, detectBrowserPlatform, getInstalledBrowsers, install, resolveBuildId } from '@puppeteer/browsers';
import type { BrowserType } from 'playwright';
import type { EngineName, Installable, InstallJob, InstallRequest, Target } from '../../../shared/protocol.ts';
import { UserError } from '../provider.ts';

const require = createRequire(import.meta.url);
type Playwright = typeof import('playwright');
export type Family = 'chromium' | 'firefox' | 'webkit';

export interface LocalBrowser {
  id: string;
  engine: EngineName;
  family: Family;
  name: string;
  version: string;
  note?: Target['note'];
  channel?: string;
  executablePath?: string;
}

const BRANDED = [
  { id: 'chrome', engine: 'chrome', name: 'Chrome', channel: 'chrome', win: 'Google/Chrome/Application/chrome.exe', mac: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', linux: '/opt/google/chrome/chrome' },
  { id: 'edge', engine: 'edge', name: 'Edge', channel: 'msedge', win: 'Microsoft/Edge/Application/msedge.exe', mac: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', linux: '/opt/microsoft/msedge/msedge' },
] as const;

const ENGINES = [
  { engine: 'chromium', name: 'Chromium' },
  { engine: 'firefox', name: 'Firefox', note: 'firefox' },
  { engine: 'webkit', name: 'WebKit (Safari-like)', note: 'webkit' },
] as const;

/** Finds the browsers this computer can run, and downloads free ones when the tester asks. */
export class LocalBrowsers {
  readonly #playwright: Playwright;
  readonly #dir: string;
  readonly #jobs = new Map<string, InstallJob>();
  readonly #running = new Map<string, AbortController>();
  readonly #brandedVersions = new Map<string, string>();

  constructor(playwright: Playwright, dir: string) {
    this.#playwright = playwright;
    this.#dir = dir;
  }

  async list(): Promise<LocalBrowser[]> {
    const found: LocalBrowser[] = [];
    for (const item of BRANDED) {
      const file = brandedPath(item);
      if (file) found.push({ id: item.id, engine: item.engine, family: 'chromium', name: item.name, channel: item.channel, version: await this.#brandedVersion(file) });
    }
    for (const item of ENGINES) {
      if (!this.#engineReady(this.#playwright[item.engine])) continue;
      found.push({
        id: item.engine, engine: item.engine, family: item.engine, name: item.name, version: engineVersion(item.engine),
        ...('note' in item ? { note: item.note } : {}), ...(item.engine === 'chromium' ? { channel: 'chromium' } : {}),
      });
    }
    const pinned = existsSync(this.#pinnedDir) ? await getInstalledBrowsers({ cacheDir: this.#pinnedDir }) : [];
    for (const item of pinned.sort((a, b) => b.buildId.localeCompare(a.buildId, undefined, { numeric: true }))) {
      if (item.browser !== Browser.CHROME || !existsSync(item.executablePath) || this.#running.has(`chrome@${item.buildId}`)) continue;
      found.push({ id: `chrome@${item.buildId}`, engine: 'chrome', family: 'chromium', name: `Chrome ${item.buildId.split('.')[0]}`, version: item.buildId, note: 'pinned', executablePath: item.executablePath });
    }
    return found;
  }

  installable(): Installable[] {
    const missing: Installable[] = ENGINES
      .filter((item) => !this.#engineReady(this.#playwright[item.engine]))
      .map((item) => ({ engine: item.engine, name: item.name, versioned: false }));
    if (detectBrowserPlatform()) missing.push({ engine: 'chrome', name: 'Older Chrome version', versioned: true });
    return missing;
  }

  jobs(): InstallJob[] {
    return [...this.#jobs.values()];
  }

  install(request: InstallRequest): InstallJob {
    if (request.engine === 'chrome' && !request.version) throw new UserError(400, 'versionNeeded', 'Enter the Chrome version to download, for example 120.');
    const free = ENGINES.find((item) => item.engine === request.engine);
    if (request.engine !== 'chrome' && !free) throw new UserError(400, 'notSupported', 'This browser cannot be downloaded.');
    const label = free?.name ?? `Chrome ${request.version}`;
    const existing = [...this.#jobs.values()].find((job) => job.label === label);
    if (existing?.state === 'running') return existing;
    if (existing) this.#jobs.delete(existing.id);

    const job: InstallJob = { id: randomUUID(), label, state: 'running', percent: 0 };
    const abort = new AbortController();
    this.#jobs.set(job.id, job);
    this.#running.set(job.id, abort);
    const work = free ? this.#installEngine(free.engine, job, abort.signal) : this.#installChrome(request.version!, job);
    work.then(
      () => { job.state = 'done'; job.percent = 100; },
      (error: Error) => { job.state = 'failed'; job.error = error.message.split('\n')[0] ?? 'Unknown error'; },
    ).finally(() => this.#running.delete(job.id));
    return job;
  }

  /** Stops downloads that are still running. */
  close(): void {
    for (const abort of this.#running.values()) abort.abort();
  }

  get #pinnedDir(): string {
    return path.join(this.#dir, 'pinned');
  }

  #engineReady(type: BrowserType): boolean {
    const file = type.executablePath();
    if (!existsSync(file)) return false;
    // Playwright writes this marker last, so a half-finished download is not offered.
    const folder = path.relative(this.#dir, file).split(path.sep)[0];
    return !!folder && existsSync(path.join(this.#dir, folder, 'INSTALLATION_COMPLETE'));
  }

  #installEngine(engine: Family, job: InstallJob, signal: AbortSignal): Promise<void> {
    const cli = path.join(path.dirname(require.resolve('playwright/package.json')), 'cli.js');
    const args = [cli, 'install', engine, ...(engine === 'chromium' ? ['--no-shell'] : [])];
    const child = spawn(process.execPath, args, { env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: this.#dir }, stdio: ['ignore', 'pipe', 'pipe'], signal, windowsHide: true });
    let errors = '';
    child.stdout.on('data', (chunk: Buffer) => {
      const percent = /(\d{1,3})% of/.exec(chunk.toString())?.[1];
      if (percent) job.percent = Math.min(99, Number(percent));
    });
    child.stderr.on('data', (chunk: Buffer) => { errors = (errors + chunk.toString()).slice(-2000); });
    return new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(errors.trim() || `The download stopped with code ${code}.`))));
    });
  }

  async #installChrome(version: string, job: InstallJob): Promise<void> {
    const platform = detectBrowserPlatform();
    if (!platform) throw new Error('Older Chrome versions are not published for this kind of computer.');
    const missing = `Chrome ${version} cannot be downloaded. Google publishes versions from 113 onwards.`;
    const buildId = await resolveBuildId(Browser.CHROME, platform, version);
    // An unknown milestone comes back unchanged instead of as a full version number.
    if (!/^\d+\.\d+\.\d+\.\d+$/.test(buildId)) throw new Error(missing);
    const options = { browser: Browser.CHROME, buildId, platform, cacheDir: this.#pinnedDir } as const;
    if (!(await canDownload(options))) throw new Error(missing);
    const key = `chrome@${buildId}`;
    this.#running.set(key, new AbortController());
    try {
      await install({ ...options, downloadProgressCallback: (done, total) => { job.percent = Math.min(99, Math.floor((done / total) * 100)); } });
    } finally {
      this.#running.delete(key);
    }
  }

  async #brandedVersion(file: string): Promise<string> {
    if (process.platform === 'win32') {
      // Chrome and Edge keep their files in a folder named after the version.
      const versions = readdirSync(path.dirname(file)).filter((name) => /^\d+(\.\d+){3}$/.test(name));
      return versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0] ?? '';
    }
    const known = this.#brandedVersions.get(file);
    if (known !== undefined) return known;
    const output = await promisify(execFile)(file, ['--version'], { timeout: 5000 }).then((result) => result.stdout, () => '');
    const version = /\d+(\.\d+)+/.exec(output)?.[0] ?? '';
    this.#brandedVersions.set(file, version);
    return version;
  }
}

function brandedPath(item: (typeof BRANDED)[number]): string | undefined {
  const { ProgramFiles, LOCALAPPDATA } = process.env;
  const candidates = process.platform === 'win32'
    ? [ProgramFiles, process.env['ProgramFiles(x86)'], LOCALAPPDATA].filter((root) => root !== undefined).map((root) => path.join(root, item.win))
    : [process.platform === 'darwin' ? item.mac : item.linux];
  return candidates.find((file) => existsSync(file));
}

function engineVersion(engine: Family): string {
  const file = path.join(path.dirname(require.resolve('playwright-core/package.json')), 'browsers.json');
  const list = JSON.parse(readFileSync(file, 'utf8')) as { browsers: { name: string; browserVersion?: string }[] };
  return list.browsers.find((item) => item.name === engine)?.browserVersion ?? '';
}
