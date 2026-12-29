import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { mac } from './providers/ios/mac.ts';
import type { Package } from './providers/packages.ts';

const VERSION = '2026.12.2';
const BASE = `https://github.com/cloudflare/cloudflared/releases/download/${VERSION}/cloudflared-`;
const PACKAGES: Record<string, Package> = {
  'darwin-arm64': { url: `${BASE}darwin-arm64.tgz`, size: 20_120_113, hash: 'sha256:9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3' },
  'darwin-x64': { url: `${BASE}darwin-amd64.tgz`, size: 22_082_726, hash: 'sha256:f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97' },
  'linux-x64': { url: `${BASE}linux-amd64`, size: 40_733_367, hash: 'sha256:758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2' },
  'win32-x64': { url: `${BASE}windows-amd64.exe`, size: 56_006_800, hash: 'sha256:6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264' },
};
const ADDRESS = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/;
const START_MS = 60_000;

export interface Tunnel { url: string; closed: Promise<void>; close(): void }

/**
 * Gives a server on this computer a temporary public address, without an account and without opening
 * the firewall. Cloudflare, which runs this free service, passes the data on.
 */
export async function openTunnel(port: number, folder: string): Promise<Tunnel> {
  const file = await download(folder);
  // An own empty settings file, so that settings for other tunnels on this computer are not used.
  const settings = path.join(folder, 'tunnel.yml');
  writeFileSync(settings, '');
  const child = spawn(file, ['tunnel', '--config', settings, '--no-autoupdate', '--url', `http://127.0.0.1:${port}`, '--http-host-header', `127.0.0.1:${port}`], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  const closed = new Promise<void>((resolve) => { child.once('exit', () => resolve()); child.once('error', () => resolve()); });
  const lines: string[] = [];
  let url = '';
  let registered = false;
  await new Promise<void>((resolve, reject) => {
    const fail = () => reject(new Error(`The tunnel could not be opened.\n${lines.slice(-5).join('\n')}`));
    const timer = setTimeout(() => { child.kill(); fail(); }, START_MS);
    void closed.then(() => { clearTimeout(timer); fail(); });
    createInterface({ input: child.stderr }).on('line', (line) => {
      if (lines.push(line) > 50) lines.shift();
      url ||= ADDRESS.exec(line)?.[0] ?? '';
      registered ||= line.includes('Registered tunnel connection');
      if (url && registered) { clearTimeout(timer); resolve(); }
    });
  });
  return { url, closed, close: () => { child.kill(); } };
}

async function download(folder: string): Promise<string> {
  const source = PACKAGES[`${process.platform}-${process.arch}`];
  if (!source) throw new Error('There is no tunnel program for this kind of computer.');
  const file = path.join(folder, `cloudflared-${VERSION}${process.platform === 'win32' ? '.exe' : ''}`);
  if (existsSync(file)) return file;
  mkdirSync(folder, { recursive: true });
  const response = await fetch(source.url);
  if (!response.ok) throw new Error(`The download server answered ${response.status}.`);
  const data = Buffer.from(await response.arrayBuffer());
  const [algorithm = '', expected] = source.hash.split(':');
  if (createHash(algorithm).update(data).digest('hex') !== expected) throw new Error('The tunnel program is damaged. Try again.');
  const part = `${file}.part`;
  if (source.url.endsWith('.tgz')) {
    writeFileSync(`${part}.tgz`, data);
    await mac('tar', ['-xzf', `${part}.tgz`, '-C', folder, 'cloudflared']);
    renameSync(path.join(folder, 'cloudflared'), part);
    rmSync(`${part}.tgz`);
  } else writeFileSync(part, data);
  chmodSync(part, 0o755);
  renameSync(part, file);
  return file;
}

/** Waits until the new address answers from outside. The names of new addresses take a moment to spread. */
export async function untilReachable(url: string, token: string, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const ok = await fetch(`${url}/api/sessions`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) }).then((response) => response.ok, () => false);
    if (ok) return;
    if (Date.now() > deadline) throw new Error('The tunnel was opened, but it does not answer.');
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
