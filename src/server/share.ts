/**
 * Lets one BrowserHarbor elsewhere use the browsers and phones of this computer:
 *   npm run share -- <link key> [--name "Office Mac"] [--minutes 60]
 * It prints a link code that only the owner of the link key can read.
 */
import { randomBytes } from 'node:crypto';
import { hostname } from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { loadConfig } from './config.ts';
import { createProviders } from './providers/all.ts';
import { isLinkKey, writeLinkCode } from './providers/remote/linkCode.ts';
import { startServer } from './server.ts';
import { openTunnel, untilReachable } from './tunnel.ts';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { name: { type: 'string' }, minutes: { type: 'string' } } });
const linkKey = positionals[0]?.trim() ?? '';
if (!isLinkKey(linkKey)) {
  console.error('Give the link key from the other BrowserHarbor. You find it on its start page under "Use another computer":\n\n  npm run share -- <link key>');
  process.exit(1);
}

const own = loadConfig();
const home = path.join(own.home, 'share');
// The same browsers and phones, but separate records, and a new token every time.
const config = { ...loadConfig({ ...process.env, BROWSERHARBOR_HOME: home }), port: 0, browsersDir: own.browsersDir, androidDir: own.androidDir, iosDir: own.iosDir };
const token = randomBytes(32).toString('base64url');
const server = await startServer(config, await createProviders(config), null, token);

let stopping = false;
const stop = async (reason: string, code = 0) => {
  if (stopping) process.exit(1);
  stopping = true;
  console.log(reason);
  tunnel?.close();
  await server.stop().catch(console.error);
  process.exit(code);
};
let tunnel: Awaited<ReturnType<typeof openTunnel>> | undefined;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => void stop('Stopped.'));

try {
  tunnel = await openTunnel(Number(new URL(server.url).port), path.join(own.home, 'tools'));
  await untilReachable(tunnel.url, token);
  const code = writeLinkCode({ name: (values.name ?? hostname()).slice(0, 60), url: tunnel.url, token }, linkKey);
  console.log(`\nPaste this link code into BrowserHarbor on your own computer, under "Use another computer":\n\n${code}\n\nKeep this program running while you test. Press Ctrl+C to stop sharing.`);
  void tunnel.closed.then(() => stop('The tunnel was closed. Start sharing again for a new link code.', 1));
  const minutes = Number(values.minutes);
  if (minutes > 0) setTimeout(() => void stop(`Stopped after ${minutes} minutes.`), minutes * 60_000);
} catch (error) {
  await stop((error as Error).message, 1);
}
