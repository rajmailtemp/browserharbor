import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { gone, started } from '../leftovers.ts';
import { SKIP } from '../androidSuite.ts';
import { until } from '../helpers.ts';
import { startHubProcess } from '../hubProcess.ts';

// All phones of a computer share adb and netsimd. They stay as long as any other phone needs them.
const phoneProcesses = async (pid: number) => (await started(pid)).filter((item) => !/^(adb|netsimd)/i.test(path.basename(item.name)));

for (const [how, end] of [
  ['the server is killed', async (hub: Awaited<ReturnType<typeof startHubProcess>>) => { hub.child.kill('SIGKILL'); await hub.exited; }],
  ['the server is stopped', async (hub: Awaited<ReturnType<typeof startHubProcess>>) => assert.equal(await hub.stop(), 0)],
] as const) {
  test(`no virtual phone keeps running after ${how}`, { skip: SKIP }, async (t) => {
    const hub = await startHubProcess(t);
    const session = await hub.create('virtual-phone');
    const live = await hub.watch(session.id);
    await live.sees('a picture', () => live.firstFrame);
    // Windows can answer without the newest processes, so ask until the phone is in the list.
    const own = await until('the phone among the processes', async () => { const all = await phoneProcesses(hub.child.pid!); return all.some((item) => /qemu/i.test(item.name)) && all; });
    await end(hub);
    // An emulator that is busy gives itself 20 seconds to close, and then ends itself.
    await gone('all processes of the phone', own, 40_000);
  });
}
