import { descendants, processes, until, type ProcessInfo } from './helpers.ts';
import type { startHubProcess } from './hubProcess.ts';

const ENGINES = ['chrome', 'edge', 'firefox', 'webkit'];

/** Processes started by the server, not counting the short-lived console helper on Windows. */
export const started = async (pid: number) => descendants(await processes(), pid).filter((item) => !/conhost/i.test(item.name));

export const gone = (what: string, before: ProcessInfo[]) => until(what, async () => {
  const alive = new Set((await processes()).map((item) => item.key));
  return before.every((item) => !alive.has(item.key));
}, 20_000);

export const availableEngines = async (hub: Awaited<ReturnType<typeof startHubProcess>>) => {
  const { targets } = await hub.targets();
  return ENGINES.filter((id) => targets.some((target) => target.id === id));
};
