/**
 * A device that stays on after the session, like a real phone. The virtual phone is started by the
 * test itself, so BrowserHarbor sees it as somebody else's device and has to clean it.
 * To test a real phone instead, connect it and set BROWSERHARBOR_TEST_PHONE to its serial number.
 */
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { AdbClient } from '../../src/server/providers/android/adb.ts';
import { AndroidProvider } from '../../src/server/providers/android/index.ts';
import { VirtualPhones, type RunningPhone } from '../../src/server/providers/android/virtualPhone.ts';
import { androidSuite, APP, installDemo, logs, SKIP } from '../androidSuite.ts';
import { TEST_ANDROID, until } from '../helpers.ts';
import { startHubProcess } from '../hubProcess.ts';

const adb = new AdbClient(Number(process.env.ANDROID_ADB_SERVER_PORT) || 5037);
const phones = new VirtualPhones(TEST_ANDROID, adb);
/** Starts adb if it is not running, as it would be on a computer with a connected phone. */
const owner = new AndroidProvider({ androidDir: TEST_ANDROID });
let phone: RunningPhone | undefined;
let serial = process.env.BROWSERHARBOR_TEST_PHONE ?? '';

const settings = () => adb.text(serial, 'settings get system accelerometer_rotation; settings get system user_rotation; settings get global http_proxy; settings get global stay_on_while_plugged_in; settings get global wifi_on; settings get global mobile_data; pm list packages | grep browserharbor; ls /data/local/tmp | grep browserharbor; ps -A | grep app_process; true');

void describe('connected phone', { skip: serial ? false : SKIP }, () => {
  before(async () => {
    await owner.targets();
    if (serial) return;
    phone = await phones.start();
    serial = phone.serial;
    // Settings that the owner of the phone chose, and that must be there again afterwards.
    await adb.text(serial, 'settings put system accelerometer_rotation 0; settings put system user_rotation 0; settings put global http_proxy 10.9.8.7:3128');
  });
  after(async () => {
    await phone?.stop();
    await owner.close();
  });

  androidSuite((id) => id === `android:${serial}`);

  test('the settings of the phone are as they were, even after the server was killed', async (t) => {
    const first = await until('the last session to be gone', async () => { const now = await settings(); return /browserharbor|app_process/.test(now) ? '' : now; });
    if (phone) assert.match(first, /^0\r?\n0\r?\n10\.9\.8\.7:3128/);

    const hub = await startHubProcess(t);
    const session = await hub.create(`android:${serial}`);
    const live = await hub.watch(session.id);
    assert.equal((await installDemo(hub, session)).status, 204);
    await logs(live, /^places/);
    live.send({ type: 'rotate' });
    live.send({ type: 'connection', speed: '3g' });
    await live.sees('the slow connection', () => live.state.connection === '3g', 40_000);
    assert.match(await settings(), new RegExp(APP));

    hub.child.kill('SIGKILL');
    await until('the phone to clean itself', async () => (await settings()) === first, 40_000);
  });
});
