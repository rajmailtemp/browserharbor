/**
 * Downloads what the tests need, using the same code as the dashboard's download buttons.
 * `npm run test:setup` gets browsers. `npm run test:setup -- android` gets the virtual phone (2.4 GB) and
 * accepts Google's terms for it: https://developer.android.com/studio/terms
 * `npm run test:setup -- ios` prepares iPhone simulators and builds the demo app, on a Mac with Xcode.
 */
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import type { InstallRequest } from '../src/shared/protocol.ts';
import { AndroidProvider } from '../src/server/providers/android/index.ts';
import { IosProvider } from '../src/server/providers/ios/index.ts';
import { LocalProvider } from '../src/server/providers/local/index.ts';

const browsersDir = process.env.BROWSERHARBOR_BROWSERS_DIR ?? path.resolve('.cache/browsers');
const provider = await LocalProvider.create({ browsersDir, frameQuality: 70, browserSandbox: true });
const android = process.argv[2] === 'android';
const phones = new AndroidProvider({ androidDir: process.env.BROWSERHARBOR_ANDROID_DIR ?? path.resolve('.cache/android') });
const ios = process.argv[2] === 'ios';
const simulators = new IosProvider({ iosDir: process.env.BROWSERHARBOR_IOS_DIR ?? path.resolve('.cache/ios') });
const wanted: InstallRequest[] = android || ios ? [] : [{ engine: 'chromium' }, { engine: 'firefox' }, { engine: 'webkit' }, { engine: 'chrome', version: '120' }];
const ready = new Set((await provider.targets()).map((target) => target.id.replace(/\..*/, '')));
for (const request of wanted) {
  if (!ready.has(request.version ? `${request.engine}@${request.version}` : request.engine)) provider.install(request);
}
if (android && phones.installable().some((item) => item.engine === 'virtualPhone')) phones.install({ engine: 'virtualPhone' });
if (ios && simulators.installable().length > 0) simulators.install({ engine: 'iosTools' });
const jobs = () => [...provider.installs(), ...phones.installs(), ...simulators.installs()];
while (jobs().some((job) => job.state === 'running')) await wait(250);
for (const job of jobs()) console.log(job.label, job.state, job.error ?? '');
console.log('Ready:', (await provider.targets()).map((target) => `${target.name} ${target.version}`).join(', '));
await phones.close();
if (ios) await import('./build-demo-ios.ts');
if (jobs().some((job) => job.state === 'failed')) process.exit(1);
