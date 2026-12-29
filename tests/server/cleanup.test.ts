import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startHubProcess } from '../hubProcess.ts';
import { availableEngines, gone, started, withoutHelper } from '../leftovers.ts';

test('closing sessions normally leaves no browser behind', async (t) => {
  const hub = await startHubProcess(t);
  const sessions = await Promise.all((await availableEngines(hub)).map((id) => hub.create(id)));
  const running = await started(hub.child.pid!);
  assert.ok(running.length >= sessions.length && sessions.length >= 2, `found ${running.length} processes`);
  await Promise.all(sessions.map((session) => hub.end(session.id)));
  await gone('browsers to disappear after a normal close', withoutHelper(running));
});

test('the idle timeout leaves no browser behind', async (t) => {
  // GitHub's Macs need longer to open every browser than other computers wait here.
  const minutes = process.platform === 'darwin' ? 0.75 : 0.15;
  const hub = await startHubProcess(t, { idleTimeoutMinutes: minutes });
  const sessions = await Promise.all((await availableEngines(hub)).map((id) => hub.create(id)));
  // Watch first: on a slow computer, listing the processes takes longer than the idle time.
  const live = await hub.watch(sessions.at(-1)!.id);
  const running = await started(hub.child.pid!);
  assert.ok(running.length >= sessions.length);
  await live.sees('the idle close', () => live.ended === 'idle', minutes * 60_000 + 11_000);
  await gone('browsers to disappear after the idle timeout', withoutHelper(running));
});

test('stopping the server leaves no browser behind', async (t) => {
  const hub = await startHubProcess(t);
  await Promise.all((await availableEngines(hub)).map((id) => hub.create(id)));
  const running = await started(hub.child.pid!);
  assert.ok(running.length >= 2);
  assert.equal(await hub.stop(), 0);
  await gone('browsers to disappear after the server stopped', running);
});

test('killing the server without warning leaves no browser behind', async (t) => {
  const hub = await startHubProcess(t);
  await Promise.all((await availableEngines(hub)).map((id) => hub.create(id)));
  const running = await started(hub.child.pid!);
  assert.ok(running.length >= 2);
  hub.child.kill('SIGKILL');
  await hub.exited;
  await gone('browsers to disappear after the server was killed', running);
});
