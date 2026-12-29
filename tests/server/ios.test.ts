import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { after, afterEach, before, describe, test } from 'node:test';
import { startDemo } from '../../demo/server.ts';
import { IosProvider } from '../../src/server/providers/ios/index.ts';
import type { Target } from '../../src/shared/protocol.ts';
import { providerContract } from '../contract.ts';
import { startHub, TEST_IOS, until, type LiveClient } from '../helpers.ts';
import { startHubProcess } from '../hubProcess.ts';

const DEMO = path.resolve('.cache/ios/demo-harbour-ios.zip');
const SHOTS = path.resolve('test-results/ios');
const SKIP = process.platform !== 'darwin' ? 'iPhone simulators need a Mac' : !existsSync(DEMO) ? 'Run "npm run test:setup -- ios" first' : false;
const START_MS = 120_000;

const simulators = () => (execFileSync('xcrun', ['simctl', 'list', 'devices'], { encoding: 'utf8' }).match(/BrowserHarbor (session|unfinished)/g) ?? []).length;

void describe('iPhone simulator', { skip: SKIP, concurrency: 1 }, () => {
  let hub: Awaited<ReturnType<typeof startHub>>;
  let target: Target;
  before(async () => {
    mkdirSync(SHOTS, { recursive: true });
    hub = await startHub([new IosProvider({ iosDir: TEST_IOS })]);
    // A Mac that has just started needs a while before it knows its simulators.
    target = await until(() => `a simulator; ${execFileSync('xcrun', ['simctl', 'list', 'runtimes'], { encoding: 'utf8' })}`, async () => (await (await hub.call('/api/targets')).json()).targets[0] as Target | undefined, 5 * 60_000);
    console.log(`${target.name}: ${target.presets.length} models, first ${target.presets[0]!.label}`);
    // The very first start also prepares the simulator. On a slow Mac that takes longer than a request may last.
    const started = Date.now();
    const first = await new IosProvider({ iosDir: TEST_IOS }).start({ targetId: target.id }, { event: () => undefined, frame: () => undefined });
    await first.close();
    console.log(`first start in ${Date.now() - started} ms`);
  });
  after(async () => {
    await hub?.stop();
    assert.equal(simulators(), 0, 'simulators were left behind');
  });

  // A failed test must not leave its simulator running: a small Mac has no room for the next one then.
  afterEach(async () => {
    const { sessions } = await (await hub.call('/api/sessions')).json() as { sessions: { id: string; state: string }[] };
    await Promise.all(sessions.filter((item) => item.state === 'running').map((item) => hub.call(`/api/sessions/${item.id}`, { method: 'DELETE' })));
  });

  providerContract(() => hub, () => target.id);

  const keep = async (id: string, name: string) => {
    const response = await hub.call(`/api/sessions/${id}/screenshot`, { method: 'POST' });
    assert.equal(response.status, 200);
    const data = Buffer.from(await response.arrayBuffer());
    writeFileSync(path.join(SHOTS, `${name}.png`), data);
    return data;
  };
  const line = (live: LiveClient, pattern: RegExp, timeoutMs = 60_000) => live.sees(`"${pattern}" in the log, which has: ${live.state.console.slice(-8).map((entry) => entry.text).join(' | ')}`, () => live.state.console.findLast((entry) => pattern.test(entry.text)), timeoutMs);
  /** Opens a session with the demo app in it. */
  const demo = async () => {
    const started = Date.now();
    const { id } = await hub.create({ targetId: target.id });
    console.log(`started in ${Date.now() - started} ms`);
    const live = await hub.watch(id);
    await live.sees('the first picture', () => live.lastFrame, START_MS);
    const install = await hub.call(`/api/sessions/${id}/apps?name=demo-harbour-ios.zip`, { method: 'POST', body: readFileSync(DEMO), headers: { 'content-type': 'application/octet-stream' } });
    assert.equal(install.status, 204, await install.text());
    await line(live, /^places /, START_MS);
    const at = (item: string) => {
      const text = live.state.console.findLast((entry) => entry.text.startsWith('places '))!.text;
      const [, width, height] = /places (\d+),(\d+)/.exec(text)!.map(Number);
      const [, x, y] = new RegExp(` ${item}=(\\d+),(\\d+)`).exec(text)!.map(Number);
      return { x: (x! / width!) * live.state.viewport.width, y: (y! / height!) * live.state.viewport.height };
    };
    const tap = (item: string) => { const { x, y } = at(item); live.click(x, y); };
    return { id, live, tap, end: () => hub.call(`/api/sessions/${id}`, { method: 'DELETE' }) };
  };

  /** Shows what macOS itself wrote about a crash. */
  const showCrashFiles = (live: LiveClient) => {
    const folder = path.join(homedir(), 'Library/Logs/DiagnosticReports');
    const files = existsSync(folder) ? readdirSync(folder) : [];
    console.log(`log: ${live.state.console.slice(-12).map((entry) => entry.text).join(' | ')}\ncrash reports: ${files.join(', ')}`);
    for (const file of files.filter((name) => name.startsWith('DemoHarbour'))) console.log(readFileSync(path.join(folder, file), 'utf8').slice(0, 1500));
  };

  test('an app is installed and used by touch and keyboard', async () => {
    const { id, live, tap, end } = await demo();
    assert.deepEqual(live.state.apps, [{ id: 'org.browserharbor.demo', name: 'Demo harbour', version: '1.0' }]);
    await line(live, /printed by the demo/);
    const before = live.lastFrame!.data;
    const pressed = Date.now();
    tap('count');
    await line(live, /^clicked 1$/);
    console.log(`tap to app log: ${Date.now() - pressed} ms`);
    await until('the picture to change', () => !live.lastFrame!.data.equals(before));
    for (let i = 2; i <= 6; i++) { tap('count'); await line(live, new RegExp(`^clicked ${i}$`)); }
    tap('error');
    assert.equal((await line(live, /The crane is stuck/)).level, 'error');
    tap('name');
    await line(live, /^name focused$/);
    for (const key of 'Ferry 7') live.press(key);
    await line(live, /^typed Ferry 7$/);
    live.press('Backspace');
    // The iPhone's log leaves out spaces at the end of a line.
    await live.sees('one letter less', () => /^typed Ferry ?$/.test(live.state.console.findLast((entry) => entry.text.startsWith('typed '))!.text), 60_000);
    live.send({ type: 'text', text: 'Zoé कखग' });
    await line(live, /^typed Ferry Zoé कखग$/);
    await keep(id, 'typing');
    await end();
  });

  test('the screen turns, app links open, and the location is set', async () => {
    const { id, live, tap, end } = await demo();
    live.send({ type: 'rotate' });
    await live.sees('the wide picture', () => live.state.viewport.width > live.state.viewport.height, 60_000);
    await live.sees('the app to lay itself out again', () => { const [, w, h] = /places (\d+),(\d+)/.exec(live.state.console.findLast((entry) => entry.text.startsWith('places '))!.text)!.map(Number); return w! > h!; });
    tap('count');
    await line(live, /^clicked 1$/);
    await keep(id, 'turned');
    live.send({ type: 'rotate' });
    await live.sees('the upright picture', () => live.state.viewport.width < live.state.viewport.height, 60_000);

    live.send({ type: 'navigate', url: 'harbour://berth/7' });
    // iOS asks first whether the app may open the link. The answer is the right button in the middle of the screen.
    const opened = () => live.state.console.some((entry) => entry.text === 'link harbour://berth/7');
    for (let attempt = 0; attempt < 10 && !opened(); attempt++) {
      await until('the link', opened, 5000).catch(() => live.click(live.state.viewport.width * 0.7, live.state.viewport.height * 0.547));
    }
    if (!opened()) await keep(id, 'link');
    assert.ok(opened(), 'the link did not reach the app');
    live.send({ type: 'location', latitude: 18.95, longitude: 72.84 });
    const still = live.lastFrame!.data;
    tap('location');
    // iOS asks whether the app may see the location.
    await until('the question about the location', () => !live.lastFrame!.data.equals(still));
    await keep(id, 'location');
    live.send({ type: 'navigate', url: 'file:///etc/hosts' });
    await live.sees('the refusal', () => live.notices.some((notice) => notice.code === 'linkBlocked'));
    await end();
  });

  test('a crash is reported with its reason, and the app can be opened, cleared and removed', async () => {
    const { id, live, tap, end } = await demo();
    tap('crash');
    await live.sees('the crash notice', () => live.notices.some((notice) => notice.code === 'appCrashed'), START_MS).catch((error: Error) => { showCrashFiles(live); throw error; });
    assert.match((await line(live, /^Crash: /)).text, /the crane fell over/);
    const starts = () => live.state.console.filter((entry) => entry.text === 'started').length;
    for (const action of ['open', 'clear', 'open'] as const) {
      const before = starts();
      live.send({ type: 'app', action, appId: 'org.browserharbor.demo' });
      if (action === 'open') await live.sees('the app to start again', () => starts() > before, 60_000);
    }
    live.send({ type: 'app', action: 'remove', appId: 'org.browserharbor.demo' });
    await live.sees('the empty list', () => live.state.apps.length === 0, 60_000);
    live.send({ type: 'button', button: 'home' });
    await keep(id, 'home');
    await end();
  });

  test('a page on this computer opens in Safari', async () => {
    const page = await startDemo();
    let visits = 0;
    page.server.on('request', () => { visits++; });
    const { id } = await hub.create({ targetId: target.id, url: `${page.url}/long` });
    const live = await hub.watch(id);
    await until('Safari to load the page', () => visits > 0, START_MS);
    await live.sees('the picture', () => live.lastFrame);
    // The page is there when the picture has not changed for a while.
    let steady = live.lastFrame!.data;
    let since = Date.now();
    await until('the page to be complete', () => {
      if (!live.lastFrame!.data.equals(steady)) { steady = live.lastFrame!.data; since = Date.now(); }
      return Date.now() - since > 8000;
    }, START_MS);
    await keep(id, 'safari');
    live.send({ type: 'wheel', x: 200, y: 500, dx: 0, dy: 300 });
    await until('the page to scroll', () => !live.lastFrame!.data.equals(steady), 60_000);
    await keep(id, 'safari-scrolled');
    await hub.call(`/api/sessions/${id}`, { method: 'DELETE' });
    page.server.close();
  });

  test('files that are not simulator apps are refused with a clear reason', async () => {
    const { id } = await hub.create({ targetId: target.id });
    const install = async (name: string, body: string) => (await (await hub.call(`/api/sessions/${id}/apps?name=${name}`, { method: 'POST', body, headers: { 'content-type': 'application/octet-stream' } })).json()).error.message as string;
    assert.match(await install('photo.png', 'x'), /simulator build/);
    assert.match(await install('broken.zip', 'not a zip'), /damaged/);
    await hub.call(`/api/sessions/${id}`, { method: 'DELETE' });
  });

  test('no simulator is left behind when the server is killed', async (t) => {
    const other = await startHubProcess(t);
    const session = await other.create(target.id);
    assert.ok(session.id && simulators() > 0);
    other.child.kill('SIGKILL');
    await until('the simulator to be removed', () => simulators() === 0, START_MS);
  });
});
