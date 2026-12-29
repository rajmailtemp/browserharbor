import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.ts';
import { AndroidProvider } from './providers/android/index.ts';
import { LocalProvider } from './providers/local/index.ts';
import { startServer } from './server.ts';

const webDir = fileURLToPath(new URL('../../dist/web', import.meta.url));

try {
  const config = loadConfig();
  const server = await startServer(config, [await LocalProvider.create(config), new AndroidProvider(config)], existsSync(webDir) ? webDir : null);

  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) process.exit(1);
    stopping = true;
    console.log(`\n${signal}: closing browsers and phones. Press Ctrl+C again to stop at once.`);
    server.stop().then(() => process.exit(0), (error: unknown) => { console.error(error); process.exit(1); });
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const) {
    if (signal !== 'SIGBREAK' || process.platform === 'win32') process.on(signal, () => stop(signal));
  }
  // Lets a parent program ask for a clean stop on Windows, which has no real SIGTERM.
  process.on('message', (message) => { if (message === 'stop') stop('Stop requested'); });
  process.send?.({ url: server.url, token: server.token });

  console.log(`BrowserHarbor is running. Open this address, and keep it private:\n\n  ${server.url}/#token=${server.token}\n\nData folder: ${config.home}\nPress Ctrl+C to stop.`);
} catch (error) {
  const { code, message } = error as NodeJS.ErrnoException;
  console.error(code === 'EADDRINUSE' ? 'The port is already in use. BrowserHarbor may be running already. To use another port, set "port" in config.json.' : message);
  process.exit(1);
}
