import { fork, type ChildProcess } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { TestContext } from 'node:test';
import type { SessionSummary, TargetsResponse } from '../src/shared/protocol.ts';
import { LiveClient, TEST_ANDROID, TEST_BROWSERS, TEST_IOS } from './helpers.ts';

/** Runs BrowserHarbor as its own program, the way a user starts it. It is stopped when the test ends, even if the test fails. */
export async function startHubProcess(t: Pick<TestContext, 'after'>, settings: object = {}) {
  const home = mkdtempSync(path.join(tmpdir(), 'bh-process-'));
  writeFileSync(path.join(home, 'config.json'), JSON.stringify({ port: 0, ...settings }));
  let output = '';
  const child: ChildProcess = fork('src/server/main.ts', { env: { ...process.env, BROWSERHARBOR_HOME: home, BROWSERHARBOR_BROWSERS_DIR: TEST_BROWSERS, BROWSERHARBOR_ANDROID_DIR: TEST_ANDROID, BROWSERHARBOR_IOS_DIR: TEST_IOS }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  child.stdout!.on('data', (chunk) => { output += chunk; });
  child.stderr!.on('data', (chunk) => { output += chunk; });
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));
  const { url, token } = await new Promise<{ url: string; token: string }>((resolve, reject) => {
    child.once('message', (message) => resolve(message as { url: string; token: string }));
    void exited.then(() => reject(new Error(`The server did not start:\n${output}`)));
  });
  const call = (route: string, options: RequestInit = {}) => fetch(url + route, { ...options, headers: { authorization: `Bearer ${token}`, ...options.headers } });
  const stop = async () => {
    if (child.connected) child.send('stop');
    const code = await exited;
    await rm(home, { recursive: true, force: true, maxRetries: 5 });
    return code;
  };
  t.after(stop);
  return {
    url, token, home, child, exited, output: () => output, call,
    targets: async () => (await (await call('/api/targets')).json()) as TargetsResponse,
    create: async (targetId: string, page?: string): Promise<SessionSummary> => {
      const response = await call('/api/sessions', { method: 'POST', body: JSON.stringify({ targetId, url: page }), headers: { 'content-type': 'application/json' } });
      if (!response.ok) throw new Error(await response.text());
      return (await response.json()) as SessionSummary;
    },
    watch: (id: string) => LiveClient.open(url, token, id),
    end: async (id: string) => {
      const response = await call(`/api/sessions/${id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(await response.text());
    },
    stop,
  };
}
