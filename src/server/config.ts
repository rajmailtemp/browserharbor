import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';

/** Settings a user may put in `config.json`. Every one has a safe default. */
const Settings = z.strictObject({
  port: z.number().int().min(0).max(65_535).default(4700),
  maxSessions: z.number().int().min(1).max(64).default(4),
  idleTimeoutMinutes: z.number().positive().max(1440).default(10),
  frameQuality: z.number().int().min(20).max(100).default(70),
  keepFilesDays: z.number().min(0).max(3650).default(14),
  browsersDir: z.string().min(1).optional(),
  browserSandbox: z.boolean().default(true),
  androidDir: z.string().min(1).optional(),
  adbPath: z.string().min(1).optional(),
  iosDir: z.string().min(1).optional(),
});

export type Config = Required<Omit<z.infer<typeof Settings>, 'adbPath'>> & { adbPath?: string | undefined; home: string; filesDir: string; databaseFile: string };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const home = path.resolve(env.BROWSERHARBOR_HOME || path.join(homedir(), '.browserharbor'));
  mkdirSync(home, { recursive: true, mode: 0o700 });
  const file = path.join(home, 'config.json');
  if (!existsSync(file)) writeFileSync(file, '{}\n');

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${file} is not valid JSON: ${(error as Error).message}`, { cause: error });
  }
  const parsed = Settings.safeParse(raw);
  if (!parsed.success) throw new Error(`${file} has a wrong setting:\n${z.prettifyError(parsed.error)}`);

  const filesDir = path.join(home, 'files');
  mkdirSync(filesDir, { recursive: true });
  return {
    ...parsed.data,
    browsersDir: path.resolve(env.BROWSERHARBOR_BROWSERS_DIR || parsed.data.browsersDir || path.join(home, 'browsers')),
    androidDir: path.resolve(env.BROWSERHARBOR_ANDROID_DIR || parsed.data.androidDir || path.join(home, 'android')),
    iosDir: path.resolve(env.BROWSERHARBOR_IOS_DIR || parsed.data.iosDir || path.join(home, 'ios')),
    home, filesDir, databaseFile: path.join(home, 'browserharbor.db'),
  };
}
