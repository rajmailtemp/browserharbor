// Times every step of starting a virtual phone and installing an app.
import { createReadStream } from 'node:fs';
import { AdbClient } from '../src/server/providers/android/adb.ts';
import { AndroidProvider } from '../src/server/providers/android/index.ts';

const zero = Date.now();
let phone: { adb: AdbClient; serial: string } | undefined;
const timed = <T>(what: string, work: Promise<T>): Promise<T> => {
  const from = Date.now();
  return work.finally(() => console.log(`${String(from - zero).padStart(7)} +${String(Date.now() - from).padStart(6)} ms  ${what.slice(0, 130).replace(/\n/g, ' ')}`));
};
const { shell, push } = AdbClient.prototype;
AdbClient.prototype.shell = function (serial, command, timeoutMs) { phone = { adb: this, serial }; return timed(command, shell.call(this, serial, command, timeoutMs)); };
AdbClient.prototype.push = function (serial, content, file) { return timed('push', push.call(this, serial, content, file)); };

const provider = new AndroidProvider({ androidDir: process.env.BROWSERHARBOR_ANDROID_DIR ?? '.cache/android' });
const install = (session: { installApp?: (name: string, content: ReturnType<typeof createReadStream>) => Promise<void> }) => timed('=== INSTALL', session.installApp!('demo-harbour.apk', createReadStream('demo/demo-harbour.apk')));
for (let round = 1; round <= 2; round++) {
  console.log(`--- round ${round}`);
  const session = await timed('=== START', provider.start({ targetId: 'virtual-phone' }, { event: () => undefined, frame: () => undefined }));
  await install(session);
  const { adb, serial } = phone!;
  const run = async (command: string) => console.log((await adb.shell(serial, `${command} 2>&1`, 90_000)).stdout.toString().trim().slice(0, 900));
  if (round === 1) await run('pm help | grep -i -A4 "dexopt\\|staged-ready\\|--fastdeploy\\|enable-rollback"');
  await run('top -b -n 1 -m 8 | tail -9');
  await run('am wait-for-broadcast-barrier');
  await run('am wait-for-broadcast-barrier');
  await run('cp $(pm path org.browserharbor.demo | cut -d: -f2) /data/local/tmp/again.apk; pm uninstall org.browserharbor.demo');
  await run('time pm install -t /data/local/tmp/again.apk');
  await run('pm uninstall org.browserharbor.demo');
  await run(round === 1 ? 'time pm install -t --dexopt-compiler-filter=skip /data/local/tmp/again.apk' : 'S=$(stat -c %s /data/local/tmp/again.apk); time cmd package install -t -S $S < /data/local/tmp/again.apk');
  await run('timeout 30 am wait-for-broadcast-barrier');
  await session.close();
}
await provider.close?.();
process.exit(0);
