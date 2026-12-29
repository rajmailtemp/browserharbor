import { descendants, processes, until, type ProcessInfo } from './helpers.ts';
import type { startHubProcess } from './hubProcess.ts';

const ENGINES = ['chrome', 'edge', 'firefox', 'webkit'];

/** Processes started by the server, not counting the short-lived console helper on Windows. */
export const started = async (pid: number) => descendants(await processes(), pid).filter((item) => !/conhost/i.test(item.name));

/** Without the small helper that waits for the server's end. It stays while the server runs. */
export const withoutHelper = (list: ProcessInfo[]) => list.filter((item) => !/(^|\/)(sh|cat)$/.test(item.name));

export const gone = async (what: string, before: ProcessInfo[], timeoutMs = process.platform === 'darwin' ? 60_000 : 20_000) => {
  let left = before;
  await until(what, async () => {
    const alive = new Set((await processes()).map((item) => item.key));
    left = before.filter((item) => alive.has(item.key));
    return left.length === 0;
  }, timeoutMs).catch((error: Error) => { throw new Error(`${error.message}; still there: ${left.map((item) => item.name).join(', ')}`); });
};

export const availableEngines = async (hub: Awaited<ReturnType<typeof startHubProcess>>) => {
  const { targets } = await hub.targets();
  return ENGINES.filter((id) => targets.some((target) => target.id === id));
};
