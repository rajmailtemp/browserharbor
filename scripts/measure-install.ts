// Finds out how long to wait after installing before an app may be opened without being restarted.
import { createReadStream } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { AdbClient } from '../src/server/providers/android/adb.ts';
import { AndroidProvider } from '../src/server/providers/android/index.ts';

let phone: { adb: AdbClient; serial: string } | undefined;
const { shell } = AdbClient.prototype;
AdbClient.prototype.shell = function (serial, command, timeoutMs) { phone = { adb: this, serial }; return shell.call(this, serial, command, timeoutMs); };

const FILE = '/data/local/tmp/app.apk';
const ID = 'org.browserharbor.demo';
// Ends as soon as Android's own process has no news waiting any more.
const SYSTEM = 'timeout 6 am wait-for-broadcast-barrier 2>&1 | while read -r line; do case "$line" in *system/1000*) ;; *) break;; esac; done';
const provider = new AndroidProvider({ androidDir: process.env.BROWSERHARBOR_ANDROID_DIR ?? '.cache/android' });
for (const [name, wait] of [['none', 'true'], ['system', SYSTEM], ['one second', 'sleep 1'], ['none', 'true'], ['system', SYSTEM], ['one second', 'sleep 1'], ['six seconds', 'sleep 6']] as const) {
  const begun = Date.now();
  const session = await provider.start({ targetId: 'virtual-phone' }, { event: () => undefined, frame: () => undefined });
  const { adb, serial } = phone!;
  const run = async (command: string) => { const from = Date.now(); const text = (await adb.shell(serial, `${command} 2>&1`, 60_000)).stdout.toString().trim(); return { text, ms: Date.now() - from }; };
  console.log(`--- wait: ${name}; phone started in ${Date.now() - begun} ms`);
  await adb.push(serial, createReadStream('demo/demo-harbour.apk'), FILE);
  console.log(`install ${(await run(`pm install -R -t ${FILE}`)).ms} ms`);
  console.log(`wait ${(await run(wait)).ms} ms`);
  const opened = await run(`date +%s.%N; am start -W -n ${ID}/.MainActivity`);
  console.log(`open ${opened.ms} ms: ${opened.text.replace(/\n/g, '; ')}`);
  await sleep(12_000);
  console.log((await run(`logcat -d -v epoch -b events | grep -E "wm_(relaunch|create_activity|on_create|destroy)|am_(proc_start|kill|proc_died)|configuration_changed" | grep -E "demo|configuration" | cut -c1-230`)).text);
  console.log((await run(`logcat -d -v epoch | grep -iE "demoharbour|idmap|overlay" | cut -c1-200 | tail -14`)).text);
  await session.close();
}
await provider.close?.();
process.exit(0);
