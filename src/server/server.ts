import type { AddressInfo } from 'node:net';
import { createApp } from './app.ts';
import { Auth, loadToken } from './auth.ts';
import type { Config } from './config.ts';
import type { SessionProvider } from './providers/provider.ts';
import { SessionManager } from './sessions.ts';
import { SqliteStore } from './store.ts';

/** Phase 1 has one user and no HTTPS, so it must not be reachable from other computers. */
const HOST = '127.0.0.1';
const DAY_MS = 86_400_000;

export interface RunningServer { url: string; token: string; stop(): Promise<void> }

export async function startServer(config: Config, providers: SessionProvider[], webDir: string | null): Promise<RunningServer> {
  const token = loadToken(config.home);
  const store = new SqliteStore(config.databaseFile);
  const sessions = new SessionManager({ store, providers, maxSessions: config.maxSessions, idleTimeoutMs: config.idleTimeoutMinutes * 60_000, filesDir: config.filesDir });
  const app = createApp({ auth: new Auth(token, store.defaultActor()), sessions, providers, maxSessions: config.maxSessions, webDir });

  const cleanUp = () => void sessions.deleteFilesBefore(Date.now() - config.keepFilesDays * DAY_MS).catch(console.error);
  const cleanUpTimer = setInterval(cleanUp, DAY_MS);
  cleanUpTimer.unref();

  let stopping: Promise<void> | undefined;
  const stop = () => stopping ??= (async () => {
    clearInterval(cleanUpTimer);
    await sessions.stop();
    await Promise.all(providers.map((provider) => provider.close?.()));
    await app.close();
    store.close();
  })();

  try {
    await app.listen({ host: HOST, port: config.port });
  } catch (error) {
    await stop();
    throw error;
  }
  cleanUp();
  return { url: `http://${HOST}:${(app.server.address() as AddressInfo).port}`, token, stop };
}
