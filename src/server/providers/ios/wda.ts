import { setTimeout as wait } from 'node:timers/promises';
import type { Package } from '../packages.ts';
import { mac } from './mac.ts';
import type { Step } from './gestures.ts';

/** WebDriverAgent: the open-source program that lets other programs use an iPhone. Appium uses it too. */
export const WDA_VERSION = '16.15.3';
const WDA_ID = 'com.facebook.WebDriverAgentRunner.xctrunner';
export const WDA_APP = 'WebDriverAgentRunner-Runner.app';
const RELEASE = `https://github.com/appium/WebDriverAgent/releases/download/v${WDA_VERSION}/`;
const PACKAGES: Record<string, Package> = {
  arm64: { url: `${RELEASE}WebDriverAgentRunner-Build-Sim-arm64.zip`, size: 5_664_101, hash: 'sha256:02f22b68338bd9c63b30626bb0c639f9e7d6fb260d3b9e30e72c3eb2dd710e1e' },
  x64: { url: `${RELEASE}WebDriverAgentRunner-Build-Sim-x86_64.zip`, size: 5_664_794, hash: 'sha256:3afe526c18fdd3100228af60d8149edfcbb41feb1fd8f8a7e81738aabe54a50c' },
};
export const wdaPackage = PACKAGES[process.arch];

const START_MS = 90_000;
const REQUEST_MS = 30_000;
const SETTINGS = {
  // Pictures at half size are sharp enough in the dashboard and four times smaller.
  mjpegServerFramerate: 30, mjpegServerScreenshotQuality: 60, mjpegScalingFactor: 50, mjpegFixOrientation: true,
  // Do not wait for animations before every tap.
  waitForIdleTimeout: 0, animationCoolOffTimeout: 0,
};

/** Talks to WebDriverAgent on one simulator. */
export class Wda {
  readonly #port: number;
  #session = '';
  private constructor(port: number) { this.#port = port; }

  static async start(udid: string, ports: { control: number; pictures: number }): Promise<Wda> {
    const wda = new Wda(ports.control);
    const env = { SIMCTL_CHILD_USE_PORT: String(ports.control), SIMCTL_CHILD_MJPEG_SERVER_PORT: String(ports.pictures), SIMCTL_CHILD_USE_IP: '127.0.0.1' };
    await mac('env', [...Object.entries(env).map(([name, value]) => `${name}=${value}`), 'xcrun', 'simctl', 'launch', '--terminate-running-process', udid, WDA_ID], START_MS);
    const deadline = Date.now() + START_MS;
    while (!(await wda.#request('GET', '/status', undefined, 5000).then(() => true, () => false))) {
      if (Date.now() > deadline) throw new Error('The control program on the iPhone did not start.');
      await wait(250);
    }
    const { sessionId } = await wda.#request<{ sessionId: string }>('POST', '/session', { capabilities: { alwaysMatch: {}, firstMatch: [{}] } });
    wda.#session = sessionId;
    await wda.post('/appium/settings', { settings: SETTINGS });
    return wda;
  }

  post(route: string, body: object = {}): Promise<unknown> { return this.#request('POST', `/session/${this.#session}${route}`, body); }

  /** The size of the screen in points, which is what touches are measured in. */
  screen(): Promise<{ width: number; height: number }> { return this.#request('GET', `/session/${this.#session}/window/size`); }
  async screenshot(): Promise<Buffer> { return Buffer.from(await this.#request<string>('GET', '/screenshot'), 'base64'); }
  touch(steps: Step[]): Promise<unknown> { return this.post('/actions', { actions: [{ type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' }, actions: steps }] }); }
  type(text: string): Promise<unknown> { return this.post('/wda/keys', { value: [...text] }); }

  async #request<T>(method: string, route: string, body?: object, timeoutMs = REQUEST_MS): Promise<T> {
    const response = await fetch(`http://127.0.0.1:${this.#port}${route}`, { method, signal: AbortSignal.timeout(timeoutMs), ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
    const { value } = (await response.json()) as { value: T & { error?: string; message?: string } };
    if (!response.ok) throw new Error((value?.message ?? value?.error ?? `The iPhone answered ${response.status}.`).split('\n')[0]);
    return value;
  }
}
