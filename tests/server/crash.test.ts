import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startDemo } from '../../demo/server.ts';
import type { ProcessInfo } from '../helpers.ts';
import { startHubProcess } from '../hubProcess.ts';
import { availableEngines, gone, started, withoutHelper } from '../leftovers.ts';

test('a browser crash ends only its own session and frees the place', async (t) => {
  const hub = await startHubProcess(t, { maxSessions: 4 });
  const demo = await startDemo();
  try {
    for (const engine of await availableEngines(hub)) {
      const before = new Set((await started(hub.child.pid!)).map((item) => item.key));
      const session = await hub.create(engine, demo.url);
      const live = await hub.watch(session.id);
      await live.sees('the page', () => live.tab?.title === 'Demo harbour');
      const own = withoutHelper(await started(hub.child.pid!)).filter((item) => !before.has(item.key));
      let main = own.find((item) => item.parent === hub.child.pid) ?? own[0];
      // On Linux and macOS a small script starts WebKit. The browser itself must crash, not the script.
      while (main && /sh$/.test(main.name)) main = own.find((item) => item.parent === main!.pid);
      assert.ok(main, `${engine} has a process`);
      process.kill(main.pid, 'SIGKILL'); // Only a process that this test started.
      await live.sees(`${engine} to be reported as crashed`, () => live.ended === 'browserCrashed');
      await gone(`all processes of the crashed ${engine}`, own);
    }
    const last = await hub.create((await availableEngines(hub))[0]!);
    assert.equal(last.state, 'running');
  } finally {
    demo.server.close();
    await hub.stop();
  }
  assert.doesNotMatch(hub.output(), /Error/);
});

test('a crashed page is reported and can be reloaded', async (t) => {
  const hub = await startHubProcess(t);
  const demo = await startDemo();
  try {
    const target = (await availableEngines(hub)).find((id) => id === 'chrome' || id === 'edge');
    if (!target) return;
    const session = await hub.create(target, demo.url);
    const live = await hub.watch(session.id);
    await live.sees('the page', () => live.tab?.title === 'Demo harbour');
    // Ending the page's own process is what a real page crash looks like from outside.
    const own = withoutHelper(await started(hub.child.pid!));
    const main = own.find((item) => item.parent === hub.child.pid)!;
    // On Linux, page processes are children of a helper process, so the deepest ones are tried first.
    const depth = (item: ProcessInfo): number => { const parent = own.find((other) => other.pid === item.parent); return parent ? depth(parent) + 1 : 0; };
    for (const child of own.filter((item) => item !== main).sort((a, b) => depth(b) - depth(a))) {
      if (live.tab?.crashed) break;
      try { process.kill(child.pid, 'SIGKILL'); } catch { /* It ended by itself. */ }
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await live.sees('the crash', () => live.tab?.crashed);
    live.send({ type: 'history', action: 'reload' });
    await live.sees('the page again', () => live.state.tabs.length === 1 && !live.tab?.crashed && live.tab?.title === 'Demo harbour');
  } finally {
    demo.server.close();
    await hub.stop();
  }
});

test('the access token and typed text never reach the log', async (t) => {
  const hub = await startHubProcess(t);
  const demo = await startDemo();
  const target = (await availableEngines(hub))[0]!;
  const live = await hub.watch((await hub.create(target, `${demo.url}/?focus=name&secret=query-secret`)).id);
  await live.sees('the page', () => live.tab?.title === 'Demo harbour');
  live.send({ type: 'text', text: 'typed-secret' });
  live.press('Enter');
  await live.sees('the text to arrive', () => live.tab?.title.includes('typed-secret'));
  demo.server.close();
  await hub.stop();
  assert.equal(hub.output().split(hub.token).length - 1, 1, 'the token is printed once, in the access link');
  assert.doesNotMatch(hub.output(), /typed-secret|query-secret/);
});
