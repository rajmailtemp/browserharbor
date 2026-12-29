/** Measures four browsers running at the same time through the real server. Takes about a minute. */
import { setTimeout as wait } from 'node:timers/promises';
import jpeg from 'jpeg-js';
import { startDemo } from '../demo/server.ts';
import type { Target } from '../src/shared/protocol.ts';
import { descendants, processes, type LiveClient } from '../tests/helpers.ts';
import { startHubProcess } from '../tests/hubProcess.ts';

const WINDOW_MS = 10_000;
const CLICKS = 20;

const cleanUp: (() => unknown)[] = [];
const hub = await startHubProcess({ after: ((run: () => unknown) => cleanUp.push(run)) as never });
const demo = await startDemo();
const { targets } = await hub.targets();
const chosen = ['chrome', 'edge', 'firefox', 'webkit'].flatMap((id) => targets.find((target) => target.id === id) ?? []);

const runs: { target: Target; live: LiveClient; startMs: number; keys: Set<string> }[] = [];
for (const target of chosen) {
  const known = new Set(descendants(await processes(), hub.child.pid!).map((item) => item.key));
  const started = performance.now();
  const live = await hub.watch((await hub.create(target.id, `${demo.url}/motion`)).id);
  await live.sees('the page', () => live.lastFrame && live.tab?.title === 'Motion');
  const startMs = Math.round(performance.now() - started);
  const keys = new Set(descendants(await processes(), hub.child.pid!).filter((item) => !known.has(item.key)).map((item) => item.key));
  runs.push({ target, live, startMs, keys });
}
await wait(2000);

// Moving page: pictures per second, processor time and memory, all browsers together.
const usage = async () => {
  const all = await processes();
  const tree = descendants(all, hub.child.pid!);
  const sum = (items: typeof all) => ({ cpu: items.reduce((total, item) => total + item.cpuSeconds, 0), memory: items.reduce((total, item) => total + item.memoryMb, 0) });
  return { server: sum(all.filter((item) => item.pid === hub.child.pid)), each: runs.map((run) => sum(tree.filter((item) => run.keys.has(item.key)))) };
};
const before = await usage();
const framesBefore = runs.map((run) => run.live.frames);
const from = performance.now();
await wait(WINDOW_MS);
const seconds = (performance.now() - from) / 1000;
const frames = runs.map((run, index) => run.live.frames - framesBefore[index]!);
const after = await usage();

// Still page: time from sending a press until a picture with the new colour arrives.
const delays = await Promise.all(runs.map(async ({ live }) => {
  live.send({ type: 'navigate', url: `${demo.url}/motion?still` });
  await live.sees('the still page', () => live.tab?.url.endsWith('?still') && !live.tab.loading);
  await wait(800);
  const result: number[] = [];
  for (let click = 1; click <= CLICKS; click++) {
    const blue = click % 2 === 1;
    const pictures: { at: number; data: Buffer }[] = [];
    live.onFrame = (frame) => pictures.push(frame);
    const pressed = performance.now();
    live.click(1200, 100);
    await wait(500);
    live.onFrame = null;
    // Decoding happens after the wait, so it does not slow the measurement.
    const first = pictures.find((picture) => { const image = jpeg.decode(picture.data, { useTArray: true }); return (image.data[(100 * image.width + 1200) * 4]! < 120) === blue; });
    if (first) result.push(first.at - pressed);
  }
  return result.sort((a, b) => a - b);
}));

console.table(Object.fromEntries(runs.map(({ target, startMs }, index) => [`${target.name} ${target.version.split('.')[0]}`, {
  'pictures/s': Number((frames[index]! / seconds).toFixed(1)),
  'delay median ms': Math.round(delays[index]![CLICKS >> 1] ?? NaN), 'delay worst ms': Math.round(delays[index]!.at(-1) ?? NaN), 'presses seen': `${delays[index]!.length}/${CLICKS}`,
  'CPU % of one core': process.platform === 'win32' ? Math.round(((after.each[index]!.cpu - before.each[index]!.cpu) / seconds) * 100) : 'n/a',
  'memory MB': Math.round(after.each[index]!.memory), 'start ms': startMs,
}])));
console.log(`Server: ${Math.round(((after.server.cpu - before.server.cpu) / seconds) * 100)}% of one core, ${Math.round(after.server.memory)} MB`);
demo.server.close();
for (const run of cleanUp) await run();
