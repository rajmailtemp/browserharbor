import type { Config } from '../config.ts';
import { AndroidProvider } from './android/index.ts';
import { IosProvider } from './ios/index.ts';
import { LocalProvider } from './local/index.ts';
import type { SessionProvider } from './provider.ts';

/** Everything that can run on this computer itself. */
export async function createProviders(config: Config): Promise<SessionProvider[]> {
  return [await LocalProvider.create(config), new AndroidProvider(config), new IosProvider(config)];
}
