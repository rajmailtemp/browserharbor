import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { networkInterfaces } from 'node:os';
import { after, before, test } from 'node:test';
import { WebSocket } from 'ws';
import { canAccess } from '../../src/server/store.ts';
import { providerContract } from '../contract.ts';
import { FakePhoneProvider } from '../fakePhone.ts';
import { startHub, until } from '../helpers.ts';

const phone = new FakePhoneProvider();
let hub: Awaited<ReturnType<typeof startHub>>;
before(async () => { hub = await startHub([phone], { maxSessions: 2 }); });
after(() => hub.stop());

providerContract(() => hub, () => 'fake-phone');

const targetId = 'fake-phone';
const end = (id: string) => hub.call(`/api/sessions/${id}`, { method: 'DELETE' });

/** The status a live connection attempt gets: 101 when accepted. */
const connect = (id: string, protocols: string[], headers: Record<string, string> = {}) => new Promise<number>((resolve) => {
  const socket = new WebSocket(`${hub.url.replace('http', 'ws')}/api/sessions/${id}/live`, protocols, { headers });
  socket.on('open', () => { socket.close(); resolve(101); });
  socket.on('unexpected-response', (_request, response) => { response.resume(); resolve(response.statusCode ?? 0); });
  socket.on('error', () => undefined);
});

const rawStatus = (headers: Record<string, string>) => new Promise<number>((resolve, reject) => {
  httpRequest(`${hub.url}/api/sessions`, { headers }, (response) => { response.resume(); resolve(response.statusCode ?? 0); }).on('error', reject).end();
});

test('requests need the right token', async () => {
  for (const authorization of ['', 'Bearer ', 'Bearer wrong', hub.token, `Basic ${hub.token}`]) {
    for (const [method, route] of [['GET', '/api/targets'], ['GET', '/api/sessions'], ['POST', '/api/sessions'], ['POST', '/api/installs'], ['GET', '/api/files/x'], ['GET', '/api/unknown']]) {
      assert.equal((await fetch(hub.url + route, { method: method!, headers: { authorization } })).status, 401, `${method} ${route} with "${authorization.slice(0, 12)}"`);
    }
  }
  assert.equal((await hub.call('/api/sessions')).status, 200);
});

test('requests from other websites and host names are refused', async () => {
  const authorization = `Bearer ${hub.token}`;
  const host = new URL(hub.url).host;
  assert.equal(await rawStatus({ authorization }), 200);
  assert.equal(await rawStatus({ authorization, origin: hub.url }), 200);
  assert.equal(await rawStatus({ authorization, origin: 'https://evil.test' }), 403);
  assert.equal(await rawStatus({ authorization, origin: 'null' }), 403);
  assert.equal(await rawStatus({ authorization, origin: 'http://127.0.0.1:1' }), 403);
  assert.equal(await rawStatus({ authorization, host: 'evil.test' }), 403);
  assert.equal(await rawStatus({ authorization, host: `127.0.0.1.evil.test:${host.split(':')[1]}` }), 403);
});

test('live connections need the right token and origin', async () => {
  const { id } = await hub.create({ targetId });
  const good = ['browserharbor', `token.${hub.token}`];
  assert.equal(await connect(id, good), 101);
  assert.equal(await connect(id, good, { origin: hub.url }), 101);
  assert.equal(await connect(id, good, { origin: 'https://evil.test' }), 403);
  assert.equal(await connect(id, good, { origin: 'null' }), 403);
  assert.equal(await connect(id, good, { host: 'evil.test' }), 403);
  assert.equal(await connect(id, ['browserharbor']), 401);
  assert.equal(await connect(id, ['browserharbor', 'token.wrong']), 401);
  assert.equal(await connect('missing', good), 404);
  await end(id);
  assert.equal(await connect(id, good), 410);
});

test('the server cannot be reached from other computers', async (t) => {
  const outside = Object.values(networkInterfaces()).flat().find((item) => item?.family === 'IPv4' && !item.internal);
  if (!outside) return t.skip('this computer has no network address to try');
  await assert.rejects(fetch(`http://${outside.address}:${new URL(hub.url).port}/api/sessions`, { signal: AbortSignal.timeout(3000) }));
});

test('wrong messages close the connection and never reach the provider', async () => {
  const { id } = await hub.create({ targetId });
  for (const message of ['{', '{"type":"explode"}', '{"type":"pointer","action":"down","x":"1","y":2}', '{"type":"resize","width":99999,"height":300}', '[]']) {
    const live = await hub.watch(id);
    live.socket.send(message);
    await until(`refusal of ${message}`, () => live.socket.readyState === WebSocket.CLOSED);
  }
  assert.deepEqual(phone.sessions.at(-1)!.commands, []);
  await end(id);
});

test('the session limit also holds for requests that arrive together', async () => {
  let release = () => {};
  phone.startDelay = new Promise((resolve) => { release = resolve; });
  const requests = [1, 2, 3, 4].map(() => hub.post('/api/sessions', { targetId }));
  const refused = await Promise.race([requests[2]!, requests[3]!, requests[0]!, requests[1]!]);
  assert.equal(refused.status, 409);
  assert.match((await refused.json()).error.message, /All 2 sessions are in use/);
  release();
  phone.startDelay = Promise.resolve();
  const answers = await Promise.all(requests);
  assert.deepEqual(answers.map((item) => item.status).sort(), [201, 201, 409, 409]);
  for (const answer of answers.filter((item) => item.status === 201)) await end((await answer.json()).id);
  await end((await hub.create({ targetId })).id);
});

test('a slow viewer skips pictures and then gets the newest one', async () => {
  const { id } = await hub.create({ targetId });
  const live = await hub.watch(id, { ack: false });
  await live.sees('the first picture', () => live.lastFrame);
  const session = phone.sessions.at(-1)!;
  for (let shade = 0; shade < 100; shade++) session.show(shade);
  await until('all sent pictures to arrive', () => live.frames === 2);
  assert.equal((await hub.call('/api/sessions')).status, 200);
  assert.equal(live.frames, 2, 'only two pictures may be on their way');
  live.ack();
  await until('the newest picture', () => live.frames === 3);
  const { default: jpeg } = await import('jpeg-js');
  assert.ok(Math.abs(jpeg.decode(live.lastFrame!.data).data[0]! - 99) < 4, 'the skipped pictures must not be sent later');
  await end(id);
});

test('a viewer that falls behind in a video waits for a key frame', async () => {
  const { id } = await hub.create({ targetId });
  const live = await hub.watch(id, { ack: false });
  await live.sees('the first picture', () => live.lastFrame);
  live.ack();
  const session = phone.sessions.at(-1)!;
  session.showVideo(1);
  for (let i = 0; i < 60; i++) session.showVideo(2);
  await until('the video to pause', () => live.frames > 10);
  assert.equal((await hub.call('/api/sessions')).status, 200);
  const paused = live.frames;
  assert.ok(paused < 30, `${paused} frames were sent to a viewer that shows none`);
  const restarts = session.videoRestarts;
  // Decoders keep the last frames until more arrive, so waiting for all of them would freeze the picture for good.
  live.ack(2);
  await until('a request for a key frame', () => session.videoRestarts > restarts);
  session.showVideo(2);
  session.showVideo(1);
  await until('the video to go on', () => live.frames === paused + 1);
  assert.equal(live.lastFrame!.kind, 1, 'video can only go on at a key frame');
  await end(id);
});

test('a message that arrives after its session ended does no harm', async () => {
  const { id } = await hub.create({ targetId });
  const live = await hub.watch(id, { ack: false });
  await live.sees('the first picture', () => live.lastFrame);
  live.ack();
  const session = phone.sessions.at(-1)!;
  session.showVideo(1);
  for (let i = 0; i < 60; i++) session.showVideo(2);
  await until('the video to pause', () => live.frames > 10);
  let late = false;
  live.socket.on('message', () => { if (live.ended && !late) { late = true; live.ack(); live.press('a'); } });
  await end(id);
  await until('the connection to close', () => live.socket.readyState === WebSocket.CLOSED);
  assert.ok(late, 'the late messages were not sent');
  assert.equal((await hub.call('/api/sessions')).status, 200);
});

test('an app can be installed where the provider supports it', async () => {
  const { id } = await hub.create({ targetId });
  const live = await hub.watch(id);
  const response = await hub.call(`/api/sessions/${id}/apps?name=demo.apk`, { method: 'POST', body: Buffer.alloc(3_000_000), headers: { 'content-type': 'application/octet-stream' } });
  assert.equal(response.status, 204);
  assert.deepEqual(phone.sessions.at(-1)!.apps, [{ name: 'demo.apk', size: 3_000_000 }]);
  await live.sees('the notice', () => live.notices.some((notice) => notice.code === 'appInstalled'));
  await end(id);
});

test('a downloaded file keeps a hostile name as text only', async () => {
  const { id } = await hub.create({ targetId });
  const live = await hub.watch(id);
  const name = '../../evil\r\nx: "1".html';
  phone.sessions.at(-1)!.output.event({ type: 'download', download: { id: 'd1', name, state: 'done' } });
  const saved = await live.sees('the file', () => live.state.downloads.find((item) => item.fileId));
  assert.ok(readdirSync(hub.config.filesDir).every((file) => /^[\w-]{36}$/.test(file)));
  const response = await hub.call(`/api/files/${saved.fileId}`);
  assert.equal(await response.text(), 'fake file');
  assert.equal(response.headers.get('content-type'), 'application/octet-stream');
  assert.match(response.headers.get('content-disposition')!, /^attachment; filename="[\w. -]+"; filename\*=UTF-8''[\w.%-]+$/);
  await end(id);
});

test('records belong to a workspace', async () => {
  const record = { ownerId: 'a', workspaceId: 'one' };
  assert.equal(canAccess({ userId: 'b', workspaceId: 'one' }, record), true);
  assert.equal(canAccess({ userId: 'a', workspaceId: 'two' }, record), false);
  assert.equal((await hub.call('/api/sessions/00000000-0000-0000-0000-000000000000')).status, 404);
});

test('unused sessions close, and use keeps them open', async () => {
  const own = new FakePhoneProvider();
  const quick = await startHub([own], { idleTimeoutMinutes: 0.02 });
  try {
    const used = await quick.watch((await quick.create({ targetId })).id);
    const unused = await quick.watch((await quick.create({ targetId })).id);
    const keepUsing = setInterval(() => used.press('a'), 100);
    await unused.sees('the unused session to close', () => unused.ended === 'idle');
    await new Promise((resolve) => setTimeout(resolve, 600));
    assert.equal(used.ended, null);
    clearInterval(keepUsing);
    await used.sees('the other session to close', () => used.ended === 'idle');
    await until('both to be closed once', () => own.sessions.every((session) => session.closed === 1));
  } finally {
    await quick.stop();
  }
});

test('stopping the server closes sessions, including one that is still starting', async () => {
  const own = new FakePhoneProvider();
  const other = await startHub([own]);
  await other.create({ targetId });
  let release = () => {};
  own.startDelay = new Promise((resolve) => { release = resolve; });
  const late = other.post('/api/sessions', { targetId }).catch(() => null);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const stopped = other.stop();
  release();
  await stopped;
  await late;
  assert.deepEqual(own.sessions.map((session) => session.closed), [1, 1]);
});
