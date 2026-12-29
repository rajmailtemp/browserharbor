import { createWriteStream } from 'node:fs';
import { mkdir, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { unzip } from '../packages.ts';
import { UserError } from '../provider.ts';
import { mac } from './mac.ts';

export interface SimulatorApp { folder: string; id: string; name: string; version: string; executable: string }

/** Unpacks an uploaded app and checks that it can run on a simulator, so the tester gets a clear reason if it cannot. */
export async function unpackApp(fileName: string, content: Readable, folder: string): Promise<SimulatorApp> {
  const kind = /\.(zip|ipa|tar\.gz|tgz)$/i.exec(fileName)?.[1]?.toLowerCase();
  if (!kind) throw new UserError(400, 'notAnApp', 'Choose a simulator build: a .zip or .tar.gz file that contains the .app folder.');
  await mkdir(folder, { recursive: true });
  const archive = path.join(folder, 'upload');
  const files = path.join(folder, 'files');
  await pipeline(content, createWriteStream(archive));
  await mkdir(files);
  try {
    if (kind === 'zip' || kind === 'ipa') await unzip(archive, files, new AbortController().signal);
    else await mac('tar', ['-xzf', archive, '-C', files]);
  } catch {
    throw new UserError(422, 'installFailed', 'This file is damaged or is not a real archive.');
  }
  const app = await findApp(files);
  if (!app) throw new UserError(422, 'installFailed', 'This file contains no .app folder.');
  const info = JSON.parse(await mac('plutil', ['-convert', 'json', '-o', '-', path.join(app, 'Info.plist')]).catch(() => mac('python3', ['-c', READ_PLIST, path.join(app, 'Info.plist')]))) as Record<string, unknown>;
  const text = (key: string) => (typeof info[key] === 'string' ? (info[key] as string) : '');
  const id = text('CFBundleIdentifier');
  const executable = text('CFBundleExecutable');
  if (!/^[\w.-]{1,255}$/.test(id) || !executable) throw new UserError(422, 'installFailed', 'This app is incomplete: its Info.plist has no identifier or program name.');
  const platforms = info.CFBundleSupportedPlatforms;
  if (Array.isArray(platforms) && !platforms.includes('iPhoneSimulator')) {
    throw new UserError(422, 'deviceBuild', 'This app was built for real iPhones, so it cannot run on a simulator. Ask your developers for a simulator build (in Xcode: choose a simulator, build, then zip the .app folder).');
  }
  const kinds = (await mac('lipo', ['-archs', path.join(app, executable)]).catch(() => '')).trim();
  const wanted = process.arch === 'arm64' ? 'arm64' : 'x86_64';
  if (kinds && !kinds.split(/\s+/).includes(wanted)) throw new UserError(422, 'wrongProcessor', `This app was built for ${kinds} processors only, and this Mac needs ${wanted}. Build it for both.`);
  return { folder: app, id, executable, name: text('CFBundleDisplayName') || text('CFBundleName') || fileName, version: text('CFBundleShortVersionString') };
}

/** plutil cannot write dates and binary data as JSON, which some apps have. */
const READ_PLIST = 'import json,plistlib,sys\nprint(json.dumps(plistlib.load(open(sys.argv[1],"rb")),default=str))';

async function findApp(folder: string): Promise<string | null> {
  for (const place of ['', 'Payload', ...(await folders(folder))]) {
    const app = (await folders(path.join(folder, place))).find((name) => name.endsWith('.app'));
    if (app) return path.join(folder, place, app);
  }
  return null;
}

async function folders(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory() && entry.name !== '__MACOSX').map((entry) => entry.name);
}
