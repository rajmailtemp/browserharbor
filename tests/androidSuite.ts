import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { AdbClient } from '../src/server/providers/android/adb.ts';
import { AndroidProvider } from '../src/server/providers/android/index.ts';
import type { Capabilities, SessionSummary } from '../src/shared/protocol.ts';
import { startHub, TEST_ANDROID, until, type LiveClient } from './helpers.ts';

/** The virtual phone is a large download, so these tests only run where `npm run test:setup -- android` has prepared it. */
export const SKIP = existsSync(path.join(TEST_ANDROID, 'avd/browserharbor-phone.avd/browserharbor-ready.json')) ? false : 'the virtual phone is not prepared on this computer';
export const APP = 'org.browserharbor.demo';
const APK = readFileSync('demo/demo-harbour.apk');
const adb = new AdbClient(Number(process.env.ANDROID_ADB_SERVER_PORT) || 5037);

type Hub = Pick<Awaited<ReturnType<typeof startHub>>, 'call'>;

export async function installDemo(hub: Hub, session: SessionSummary): Promise<Response> {
  return hub.call(`/api/sessions/${session.id}/apps?name=demo-harbour.apk`, { method: 'POST', body: APK, headers: { 'content-type': 'application/octet-stream' } });
}

/** Waits for a line that the demo app writes to the phone's log. */
export async function logs(live: LiveClient, text: RegExp, after = 0, timeoutMs = 30_000): Promise<string> {
  const find = () => live.state.console.findLast((entry) => entry.id > after && text.test(entry.text));
  return (await until(String(text), find, timeoutMs).catch(() => { throw new Error(`${text} is not in the app log. Last lines: ${live.state.console.slice(-5).map((entry) => entry.text).join(' | ')}`); })).text;
}

/**
 * Taps until the app reacts, as a person would: Android ignores touches while a screen opens or turns.
 * A separate test makes sure that no tap is lost at other times.
 */
export async function tapUntil(live: LiveClient, id: string, reaction: RegExp): Promise<string> {
  const from = live.state.console.at(-1)?.id ?? 0;
  for (let attempt = 1; ; attempt++) {
    await tapControl(live, id);
    try { return await logs(live, reaction, from, 3000); } catch (error) { if (attempt === 5) throw error; }
  }
}

export async function tapControl(live: LiveClient, id: string): Promise<void> {
  const places = await logs(live, /^places/);
  const [, width, height] = /places (\d+),(\d+)/.exec(places)!.map(Number);
  const [, x, y] = new RegExp(` ${id}=(\\d+),(\\d+)`).exec(places)!.map(Number);
  live.click((x! / width!) * live.state.viewport.width, (y! / height!) * live.state.viewport.height);
}

/** What must work on any Android device. `wanted` finds the device among the targets. */
export function androidSuite(wanted: (id: string) => boolean): void {
  let hub: Awaited<ReturnType<typeof startHub>>;
  let targetId: string;
  let capabilities: Capabilities;
  let live: LiveClient;
  let session: SessionSummary;
  let failures = 0;
  // A picture often explains at once what covers the app.
  afterEach(async (t) => {
    if ((t as unknown as { passed: boolean }).passed || !session) return;
    const answer = await hub.call(`/api/sessions/${session.id}/screenshot`, { method: 'POST' });
    if (!answer.ok) return;
    mkdirSync('test-results/android', { recursive: true });
    writeFileSync(`test-results/android/${targetId.replace(/\W/g, '-')}-${++failures}.png`, Buffer.from(await answer.arrayBuffer()));
  });
  const lastId = () => live.state.console.at(-1)?.id ?? 0;

  before(async () => {
    hub = await startHub([new AndroidProvider({ androidDir: TEST_ANDROID })], { idleTimeoutMinutes: 5 });
    const target = await until('the phone', async () => (await (await hub.call('/api/targets')).json()).targets.find((item: { id: string }) => wanted(item.id)), 20_000) as { id: string; capabilities: Capabilities };
    ({ id: targetId, capabilities } = target);
    session = await hub.create({ targetId });
    live = await hub.watch(session.id);
  });
  after(() => hub?.stop());

  test('the screen arrives as video that starts with a key frame', async () => {
    const frame = await live.sees('a picture', () => live.firstFrame);
    assert.equal(frame.kind, 1);
    assert.deepEqual([...frame.data.subarray(0, 4)], [0, 0, 0, 1]);
    assert.deepEqual([frame.width, frame.height], [live.state.viewport.width, live.state.viewport.height]);
    const second = await hub.watch(session.id);
    assert.equal((await second.sees('a picture for a second viewer', () => second.firstFrame)).kind, 1);
    second.socket.close();
  });

  test('an app is installed, opens, and reacts to a tap', async () => {
    const answer = await installDemo(hub, session);
    assert.equal(answer.status, 204, await answer.text());
    await live.sees('the app in the list', () => live.state.apps.some((app) => app.id === APP && app.version === '1.0'));
    await tapUntil(live, 'count', /^clicked \d+$/);
  });

  test('no tap is lost on a screen that stands still', async () => {
    for (let round = 0; round < 20; round++) {
      const from = lastId();
      await tapControl(live, 'count');
      await logs(live, /^clicked \d+$/, from, 5000);
    }
  });

  test('typing works, also in other alphabets', async () => {
    await tapUntil(live, 'name', /^name focused$/);
    for (const key of 'Hi') live.press(key);
    await logs(live, /^typed Hi$/);
    live.send({ type: 'text', text: ' नमस्ते ☕ "$(x)"' });
    await logs(live, /^typed Hi नमस्ते ☕ "\$\(x\)"$/);
    live.press('Backspace');
    await logs(live, /^typed Hi नमस्ते ☕ "\$\(x\)$/);
    live.send({ type: 'button', button: 'back' });
  });

  test('app links open, and links that could do harm are blocked', async () => {
    live.send({ type: 'navigate', url: "harbour://berth/7?a=1&b=it's;reboot" });
    await logs(live, /^link harbour:\/\/berth\/7\?a=1&b=it's;reboot$/);
    for (const url of ['file:///sdcard/', 'content://settings/system', 'intent://x#Intent;end', 'javascript:alert(1)']) {
      live.notices.length = 0;
      live.send({ type: 'navigate', url });
      await live.sees(`${url} blocked`, () => live.notices.some((notice) => notice.code === 'linkBlocked'));
    }
  });

  test('the screen turns, and touches still land in the right place', async () => {
    const portrait = live.state.viewport;
    const from = lastId();
    live.send({ type: 'rotate' });
    await live.sees('a wide picture', () => live.state.viewport.width > live.state.viewport.height, 20_000);
    await logs(live, /^places/, from);
    await tapUntil(live, 'count', /^clicked \d+$/);
    const back = lastId();
    live.send({ type: 'rotate' });
    await live.sees('the first size again', () => live.state.viewport.width === portrait.width, 20_000);
    await logs(live, /^places/, back);
  });

  test('screenshots have the full size of the phone', async () => {
    const shot = Buffer.from(await (await hub.call(`/api/sessions/${session.id}/screenshot`, { method: 'POST' })).arrayBuffer());
    assert.equal(shot.toString('latin1', 1, 4), 'PNG');
    assert.ok(shot.readUInt32BE(16) >= live.state.viewport.width);
  });

  test('a page on this computer opens as localhost, and slow and missing networks are real', async () => {
    const opened = new Set<string | undefined>();
    const server = createServer((request, response) => { opened.add(request.url); response.end(Buffer.alloc(100_000, 65)); });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      live.send({ type: 'navigate', url: `harbour://fetch?url=http://10.0.2.2:${port}/` });
      if (capabilities.location) await logs(live, /^fetched 100000 bytes/, lastId());
      for (const [speed, slowest] of [['2g', 3000], ['3g', 500]] as const) {
        live.send({ type: 'connection', speed });
        await live.sees(`${speed} active`, () => live.state.connection === speed, 40_000);
        const from = lastId();
        live.send({ type: 'navigate', url: `harbour://fetch?url=http://10.0.2.2:${port}/` });
        const took = Number(/in (\d+) ms/.exec(await logs(live, /^fetched 100000/, from))![1]);
        assert.ok(took > slowest && took < slowest * 4, `${speed} took ${took} ms`);
      }
      live.send({ type: 'connection', speed: 'offline' });
      await live.sees('offline', () => live.state.connection === 'offline', 40_000);
      const from = lastId();
      live.send({ type: 'navigate', url: `harbour://fetch?url=http://10.0.2.2:${port}/` });
      await logs(live, /^fetch failed/, from);
      live.send({ type: 'connection', speed: 'full' });
      await live.sees('full speed', () => live.state.connection === 'full', 40_000);
      live.send({ type: 'navigate', url: `localhost:${port}/from-phone` });
      await until('the phone browser to open the page', () => opened.has('/from-phone'), 40_000);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  test('a crash is reported with its reason', async () => {
    live.send({ type: 'app', action: 'open', appId: APP });
    live.notices.length = 0;
    await tapUntil(live, 'crash', /^FATAL EXCEPTION/);
    await live.sees('the notice', () => live.notices.some((notice) => notice.code === 'appCrashed'), 20_000);
    await logs(live, /The harbour is on fire/);
  });

  test('apps of the phone itself cannot be touched, and a file that is not an app is refused', async () => {
    live.notices.length = 0;
    live.send({ type: 'app', action: 'clear', appId: 'com.android.chrome' });
    await live.sees('the refusal', () => live.notices.some((notice) => notice.code === 'commandFailed'));
    const bad = await hub.call(`/api/sessions/${session.id}/apps?name=x.apk`, { method: 'POST', body: 'not an app', headers: { 'content-type': 'application/octet-stream' } });
    assert.equal(bad.status, 422);
    assert.match((await bad.json()).error.message, /not a working Android app/);
  });

  test('ending the session leaves nothing behind', async () => {
    const device = targetId.startsWith('android:') ? targetId.slice(8) : (await adb.devices()).find((item) => /^emulator-56/.test(item.serial))!.serial;
    assert.equal((await hub.call(`/api/sessions/${session.id}`, { method: 'DELETE' })).status, 204);
    if (!targetId.startsWith('android:')) return void await until('the virtual phone to be gone', async () => !(await adb.devices()).some((item) => item.serial === device));
    const left = await adb.shell(device, `pm list packages | grep ${APP}; ls /data/local/tmp | grep browserharbor; settings get global http_proxy | grep 127`);
    assert.equal(left.stdout.toString().trim(), '');
  });
}
