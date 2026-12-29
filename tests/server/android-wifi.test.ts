import assert from 'node:assert/strict';
import { createServer, type AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { startHub } from '../helpers.ts';

/** Answers like adb does, for one phone in the Wi-Fi. */
const asked: string[] = [];
let connected = false;
let announces = true;
const adb = createServer((socket) => {
  socket.on('error', () => undefined);
  socket.once('data', (data) => {
    const service = data.toString().slice(4);
    if (!/version|devices/.test(service)) asked.push(service);
    let answer = '';
    if (service === 'host:version') answer = '0029';
    if (service === 'host:devices-l') answer = connected ? 'adb-R58M-x._adb-tls-connect._tcp unauthorized transport_id:1\n' : '';
    if (service.startsWith('host:pair:')) { answer = service.includes(':123456:') ? 'Successfully paired to 192.168.1.5:37123 [guid=adb-R58M-x]' : 'Failed: Wrong password or connection was dropped.'; }
    if (service.startsWith('host:connect:')) { connected = service.endsWith(':40001'); answer = connected ? 'connected to 192.168.1.5:40001' : 'failed to connect to 192.168.1.5:40002'; }
    if (announces && answer.startsWith('Successfully')) connected = true;
    socket.end(`OKAY${Buffer.byteLength(answer).toString(16).padStart(4, '0')}${answer}`);
  });
});

let hub: Awaited<ReturnType<typeof startHub>>;
before(async () => {
  await new Promise<void>((done) => adb.listen(0, '127.0.0.1', done));
  process.env.ANDROID_ADB_SERVER_PORT = String((adb.address() as AddressInfo).port);
  const { AndroidProvider } = await import('../../src/server/providers/android/index.ts');
  hub = await startHub([new AndroidProvider({ androidDir: 'none', adbPath: process.execPath })]);
});
after(async () => { await hub.stop(); adb.close(); });

const connect = async (phone: object) => { const answer = await hub.post('/api/phones', phone); return { status: answer.status, ...(await answer.json()) as { state?: string; error?: { message: string } } }; };

test('a wrong code, a wrong address and anything that is not an address are explained', async () => {
  assert.match((await connect({ address: '192.168.1.5:37123', code: '000000' })).error!.message, /did not accept the code/);
  assert.match((await connect({ address: '192.168.1.5:40002' })).error!.message, /did not answer/);
  asked.length = 0;
  for (const address of ['192.168.1.5', 'example.com:80', '192.168.1.5:1:host:kill', '']) assert.equal((await connect({ address })).status, 400, address);
  assert.deepEqual(asked, [], 'nothing unchecked reaches adb');
});

test('a phone that cannot announce itself is connected in a second step', async () => {
  announces = false;
  connected = false;
  assert.equal((await connect({ address: '192.168.1.5:37123', code: '123456' })).state, 'paired');
  assert.equal((await connect({ address: '192.168.1.5:40001' })).state, 'connected');
  assert.deepEqual(asked.slice(-2), ['host:pair:123456:192.168.1.5:37123', 'host:connect:192.168.1.5:40001']);
});
