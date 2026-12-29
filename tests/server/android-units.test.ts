import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { parseDevices, quote, readExactly } from '../../src/server/providers/android/adb.ts';
import { Keyboard } from '../../src/server/providers/android/keys.ts';
import { normalizeLink } from '../../src/server/providers/links.ts';
import { parseLogLine } from '../../src/server/providers/android/logcat.ts';
import { SlowProxy } from '../../src/server/providers/android/slowProxy.ts';
import { codecOf } from '../../src/web/screen.ts';

test('a message that arrives in pieces does not freeze the program', { timeout: 5000 }, async () => {
  const stream = new PassThrough({ highWaterMark: 16 });
  stream.write(Buffer.alloc(3, 1));
  setTimeout(() => stream.write(Buffer.alloc(60, 2)), 50);
  assert.equal((await readExactly(stream, 50)).length, 50);
  assert.equal((await readExactly(stream, 13)).length, 13);
  stream.end();
  await assert.rejects(readExactly(stream, 1), /closed/);
});

test('connected devices are understood, also ones that are not allowed yet', () => {
  assert.deepEqual(parseDevices('R58M12   device usb:1-1 product:a52 model:SM_A525F device:a52 transport_id:3\n192.168.1.5:5555 offline transport_id:4\nABC unauthorized usb:1-2 transport_id:5\n'), [
    { serial: 'R58M12', state: 'device', model: 'SM A525F' },
    { serial: '192.168.1.5:5555', state: 'offline', model: '' },
    { serial: 'ABC', state: 'unauthorized', model: '' },
  ]);
});

test('text cannot leave its quotes in a command on the phone', () => {
  assert.equal(quote("a'; reboot; '"), "'a'\\''; reboot; '\\'''");
});

test('only web addresses and app links may be opened', () => {
  assert.equal(normalizeLink('example.com'), 'https://example.com/');
  assert.equal(normalizeLink('localhost:3000/a'), 'http://localhost:3000/a');
  assert.equal(normalizeLink('myapp://cart/1'), 'myapp://cart/1');
  for (const bad of ['', 'file:///sdcard', 'FILE:///sdcard', ' content://sms', 'javascript:alert(1)', 'intent://x#Intent;end', 'data:text/html,x']) assert.equal(normalizeLink(bad), null, bad);
});

test('log lines are understood in both forms of the app number', () => {
  const line = parseLogLine('         1798526599.481 10181  1393  1413 E My Tag : it: broke');
  assert.deepEqual(line, { time: 1_798_526_599_481, uid: '10181', pid: '1393', level: 'error', tag: 'My Tag', text: 'it: broke' });
  assert.equal(parseLogLine('1798526599.481 u0_a181  1  1 I T: x')?.uid, 'u0_a181');
  assert.equal(parseLogLine('--------- beginning of main'), null);
});

test('letters are typed, and become shortcuts together with Ctrl', () => {
  const sent: unknown[] = [];
  const keyboard = new Keyboard({ key: (...args) => sent.push(args), text: (text) => sent.push(text) });
  for (const [action, key] of [['down', 'a'], ['up', 'a'], ['down', 'Control'], ['down', 'a'], ['up', 'a'], ['up', 'Control'], ['down', 'é'], ['down', 'Enter'], ['up', 'Enter']] as const) keyboard.key(action, key);
  assert.deepEqual(sent, ['a', ['down', 113, 0x3000], ['down', 29, 0x3000], ['up', 29, 0x3000], ['up', 113, 0], 'é', ['down', 66, 0], ['up', 66, 0]]);
});

test('the video says which decoder it needs', () => {
  assert.equal(codecOf(new Uint8Array([0, 0, 0, 1, 0x67, 0x42, 0xc0, 0x28, 1, 2])), 'avc1.42c028');
});

test('the slow connection is slow, and does not open private services of this computer', async () => {
  const site = http.createServer((_request, response) => response.end(Buffer.alloc(30_000))).listen(0, '127.0.0.1');
  await new Promise((resolve) => site.once('listening', resolve));
  const port = (site.address() as AddressInfo).port;
  const proxy = await SlowProxy.start(true);
  const get = (path: string) => new Promise<{ status: number; size: number; ms: number }>((resolve, reject) => {
    const from = performance.now();
    http.get({ host: '127.0.0.1', port: proxy.port, path, agent: false }, (response) => {
      let size = 0;
      response.on('data', (chunk: Buffer) => { size += chunk.length; });
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode!, size, ms: performance.now() - from }));
    }).on('error', reject);
  });
  const tunnel = (target: string) => new Promise<number>((resolve, reject) => {
    http.request({ host: '127.0.0.1', port: proxy.port, method: 'CONNECT', path: target, agent: false }).on('connect', (response, socket) => { socket.destroy(); resolve(response.statusCode!); }).on('error', reject).end();
  });
  try {
    proxy.speed = '2g';
    const slow = await get(`http://10.0.2.2:${port}/`);
    assert.equal(slow.size, 30_000);
    assert.ok(slow.ms > 960 && slow.ms < 3000, `took ${slow.ms} ms`);
    for (const host of ['127.0.0.1', 'localhost', '[::1]', '0.0.0.0', '127.1.2.3']) {
      assert.equal((await get(`http://${host}:${port}/`)).status, 403, host);
      assert.equal(await tunnel(`${host}:${port}`), 403, host);
    }
    // A transfer that is under way must stop too, without timers that never rest.
    const warnings: string[] = [];
    const onWarning = (warning: Error) => warnings.push(warning.name);
    process.on('warning', onWarning);
    const cut = assert.rejects(get(`http://10.0.2.2:${port}/`));
    await new Promise((resolve) => setTimeout(resolve, 500));
    proxy.speed = 'offline';
    await cut;
    await new Promise((resolve) => setTimeout(resolve, 200));
    process.off('warning', onWarning);
    assert.deepEqual(warnings, []);
    await assert.rejects(get(`http://10.0.2.2:${port}/`));
    proxy.speed = 'full';
    assert.ok((await get(`http://10.0.2.2:${port}/`)).ms < 500);
  } finally {
    proxy.close();
    site.close();
  }
});
