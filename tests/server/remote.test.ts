import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import type { Link } from '../../src/shared/protocol.ts';
import { RemoteProvider } from '../../src/server/providers/remote/index.ts';
import { LinkIdentity, writeLinkCode } from '../../src/server/providers/remote/linkCode.ts';
import { providerContract } from '../contract.ts';
import { FakePhoneProvider } from '../fakePhone.ts';
import { startHub, until } from '../helpers.ts';

/** Two complete servers: `far` has the phone, `hub` uses it through a link. */
const home = mkdtempSync(path.join(tmpdir(), 'bh-link-'));
const phone = new FakePhoneProvider();
let remote: RemoteProvider;
let hub: Awaited<ReturnType<typeof startHub>>;
let far: Awaited<ReturnType<typeof startHub>>;
let targetId = '';

const targets = async () => (await (await hub.call('/api/targets')).json()).targets as { id: string; name: string; on?: string }[];
const link = async (server: { url: string; token: string }, name = 'Far Mac') => hub.post('/api/links', { code: writeLinkCode({ name, url: server.url, token: server.token }, remote.linkKey) });

before(async () => {
  far = await startHub([phone]);
  remote = new RemoteProvider(home);
  hub = await startHub([remote]);
  assert.equal((await link(far)).status, 201);
  targetId = (await targets())[0]!.id;
});
after(async () => { await hub.stop(); await far.stop(); });

providerContract(() => hub, () => targetId);

test('a linked phone says where it is', async () => {
  assert.deepEqual((await targets()).map(({ name, on }) => ({ name, on })), [{ name: 'Fake phone', on: 'Far Mac' }]);
});

test('touches, turning and apps reach the other computer', async () => {
  const { id } = await hub.create({ targetId });
  const live = await hub.watch(id);
  await live.sees('the first picture', () => live.lastFrame);
  const session = phone.sessions.at(-1)!;
  live.click(100, 200);
  await until('the touch', () => session.commands.length === 2);
  assert.deepEqual(session.commands[0], { type: 'pointer', action: 'down', x: 100, y: 200, button: 'left' });
  live.send({ type: 'rotate' });
  await live.sees('the turned picture', () => live.lastFrame?.width === 640 && live.state.viewport.width === 640);

  const app = await hub.call(`/api/sessions/${id}/apps?name=${encodeURIComponent('ferry ü.zip')}`, { method: 'POST', body: Buffer.alloc(3_000_000), headers: { 'content-type': 'application/octet-stream' } });
  assert.equal(app.status, 204, await app.text());
  assert.deepEqual(session.apps, [{ name: 'ferry ü.zip', size: 3_000_000 }]);
  await live.sees('one notice', () => live.notices.length > 0);
  assert.deepEqual(live.notices, [{ code: 'appInstalled', detail: 'ferry ü.zip' }]);

  session.output.event({ type: 'download', download: { id: 'd1', name: 'cargo.csv', state: 'done' } });
  const file = await live.sees('the download', () => live.state.downloads.find((item) => item.fileId)?.fileId);
  assert.equal(await (await hub.call(`/api/files/${file}`)).text(), 'fake file');
  await hub.call(`/api/sessions/${id}`, { method: 'DELETE' });
  await until('the session on the other computer to close', () => session.closed === 1);
});

test('video goes through a link too, and a new viewer gets a key frame', async () => {
  const { id } = await hub.create({ targetId });
  const session = phone.sessions.at(-1)!;
  const live = await hub.watch(id);
  await live.sees('the first picture', () => live.lastFrame);
  session.showVideo(1);
  await until('the key frame', () => live.lastFrame!.kind === 1);
  await hub.call(`/api/sessions/${id}`, { method: 'DELETE' });
});

test('when the other computer stops, its sessions end and its phones disappear', async () => {
  const lost = await startHub([new FakePhoneProvider()]);
  assert.equal((await link(lost, 'Lost Mac')).status, 201);
  const lostTarget = (await targets()).find((item) => item.on === 'Lost Mac')!.id;
  const { id } = await hub.create({ targetId: lostTarget });
  const live = await hub.watch(id);
  await lost.stop();
  await live.sees('the end', () => live.ended === 'deviceLost');
  await until('the phone to disappear', async () => !(await targets()).some((item) => item.on === 'Lost Mac'), 20_000);
  const { links } = (await (await hub.call('/api/links')).json()) as { links: Link[] };
  const gone = links.find((item) => item.name === 'Lost Mac')!;
  assert.equal(gone.state, 'offline');
  assert.equal((await hub.call(`/api/links/${gone.id}`, { method: 'DELETE' })).status, 204);
  assert.ok((await targets()).length === 1, 'the other link still works');
});

test('a link code works only for the hub it was made for, and only if nothing was changed', async () => {
  const other = new LinkIdentity(mkdtempSync(path.join(tmpdir(), 'bh-link-')));
  const target = { name: 'Mac', url: 'https://example.trycloudflare.com', token: 'x'.repeat(43) };
  const code = writeLinkCode(target, other.key);
  assert.deepEqual(other.read(` ${code.slice(0, 50)}\n${code.slice(50)} `), target, 'copied with a line break');
  assert.equal(new LinkIdentity(home).read(code), null);
  assert.equal(other.read(`${code.slice(0, -4)}AAAA`), null);
  assert.equal(other.read('bh1.abc'), null);
  assert.equal(other.read(writeLinkCode({ ...target, url: 'http://example.com' }, other.key)), null, 'a token must not travel unencrypted');
  assert.ok(!code.includes(Buffer.from('trycloudflare').toString('base64url').slice(2, -2)));
  assert.equal((await hub.post('/api/links', { code })).status, 400);
  assert.equal((await hub.call('/api/links', { headers: { authorization: 'Bearer wrong' } })).status, 401);
});

test('a link that cannot be reached is refused, and links are remembered', async () => {
  const answer = await link({ url: 'http://127.0.0.1:9', token: 'x'.repeat(43) }, 'Nobody');
  assert.equal(answer.status, 502);
  assert.deepEqual(new RemoteProvider(home).links().map((item) => item.name), ['Far Mac']);
  assert.equal(new RemoteProvider(home).linkKey, remote.linkKey);
  assert.ok(readFileSync(path.join(home, 'links.json'), 'utf8').includes(far.token));
});
