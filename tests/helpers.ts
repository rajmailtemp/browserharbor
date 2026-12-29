import { execFile } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import { WebSocket } from 'ws';
import { loadConfig, type Config } from '../src/server/config.ts';
import type { SessionProvider } from '../src/server/providers/provider.ts';
import { startServer } from '../src/server/server.ts';
import { applyEvent, emptyState, FRAME_HEADER_BYTES, type Command, type CreateSession, type EndReason, type Notice, type ServerMessage, type SessionState, type SessionSummary } from '../src/shared/protocol.ts';

export const TEST_BROWSERS = process.env.BROWSERHARBOR_BROWSERS_DIR ?? path.resolve('.cache/browsers');
export const TEST_ANDROID = process.env.BROWSERHARBOR_ANDROID_DIR ?? path.resolve('.cache/android');
export const TEST_IOS = process.env.BROWSERHARBOR_IOS_DIR ?? path.resolve('.cache/ios');

type Truthy<T> = Exclude<NonNullable<T>, false | '' | 0>;

/** Waits for a condition. Tests never sleep for a fixed time and hope. */
export async function until<T>(what: string | (() => string), check: () => T | Promise<T>, timeoutMs = 15_000): Promise<Truthy<T>> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value as Truthy<T>;
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${typeof what === 'string' ? what : what()}`);
    await wait(20);
  }
}

export function testConfig(changes: Partial<Config> = {}): Config {
  const home = mkdtempSync(path.join(tmpdir(), 'bh-test-'));
  return { ...loadConfig({ BROWSERHARBOR_HOME: home, BROWSERHARBOR_BROWSERS_DIR: TEST_BROWSERS, BROWSERHARBOR_ANDROID_DIR: TEST_ANDROID, BROWSERHARBOR_IOS_DIR: TEST_IOS }), port: 0, ...changes };
}

export async function startHub(providers: SessionProvider[], changes: Partial<Config> = {}, webDir: string | null = null) {
  const config = testConfig(changes);
  const server = await startServer(config, providers, webDir);
  const call = (route: string, options: RequestInit = {}) => fetch(server.url + route, { ...options, headers: { authorization: `Bearer ${server.token}`, ...options.headers } });
  const post = (route: string, body: unknown) => call(route, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  return {
    ...server, config, call, post,
    create: async (request: CreateSession): Promise<SessionSummary> => {
      const response = await post('/api/sessions', request);
      if (response.status !== 201) throw new Error(`Session was not created: ${await response.text()}`);
      return (await response.json()) as SessionSummary;
    },
    watch: (id: string, options?: { ack?: boolean }) => LiveClient.open(server.url, server.token, id, options),
    stop: async () => {
      await server.stop();
      await rm(config.home, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

export class LiveClient {
  state: SessionState = emptyState();
  session!: SessionSummary;
  ended: EndReason | null = null;
  readonly notices: Notice[] = [];
  frames = 0;
  lastFrame: { seq: number; width: number; height: number; kind: number; data: Buffer; at: number } | null = null;
  firstFrame: LiveClient['lastFrame'] = null;
  onFrame: ((frame: NonNullable<LiveClient['lastFrame']>) => void) | null = null;
  readonly socket: WebSocket;

  private constructor(socket: WebSocket, ack: boolean) {
    this.socket = socket;
    socket.on('message', (data: Buffer, binary) => {
      if (binary) {
        this.frames++;
        this.lastFrame = { seq: data.readUInt32BE(0), width: data.readUInt16BE(4), height: data.readUInt16BE(6), kind: data[8]!, data: data.subarray(FRAME_HEADER_BYTES), at: performance.now() };
        this.firstFrame ??= this.lastFrame;
        if (ack) this.ack();
        return this.onFrame?.(this.lastFrame);
      }
      const message = JSON.parse(data.toString()) as ServerMessage;
      if (message.type === 'snapshot') { this.session = message.session; this.state = message.state; }
      else if (message.type === 'notice') this.notices.push(message.notice);
      else if (message.type === 'ended') this.ended = message.reason;
      else this.state = applyEvent(this.state, message);
    });
  }

  static async open(url: string, token: string, id: string, { ack = true } = {}): Promise<LiveClient> {
    const socket = new WebSocket(`${url.replace('http', 'ws')}/api/sessions/${id}/live`, ['browserharbor', `token.${token}`]);
    const client = new LiveClient(socket, ack);
    await new Promise((resolve, reject) => { socket.once('open', resolve); socket.once('error', reject); });
    await until('the first snapshot', () => client.session);
    return client;
  }

  /** Says that everything is shown, except the newest frames that a video decoder still holds back. */
  ack(heldBack = 0): void { this.socket.send(JSON.stringify({ type: 'ack', seq: this.lastFrame!.seq - heldBack })); }
  send(command: Command): void { this.socket.send(JSON.stringify(command)); }
  click(x: number, y: number): void {
    this.send({ type: 'pointer', action: 'down', x, y, button: 'left' });
    this.send({ type: 'pointer', action: 'up', x, y, button: 'left' });
  }
  press(key: string): void {
    this.send({ type: 'key', action: 'down', key });
    this.send({ type: 'key', action: 'up', key });
  }
  get tab() { return this.state.tabs.find((tab) => tab.active); }
  sees<T>(what: string, check: () => T, timeoutMs?: number): Promise<Truthy<T>> { return until(() => `${what}; tabs: ${JSON.stringify(this.state.tabs)}; downloads: ${JSON.stringify(this.state.downloads)}; notices: ${JSON.stringify(this.notices)}`, check, timeoutMs); }
}

export interface ProcessInfo { pid: number; parent: number; key: string; name: string; cpuSeconds: number; memoryMb: number }

/** Every process on this computer. `key` also contains the start time, because process numbers are reused. */
export async function processes(): Promise<ProcessInfo[]> {
  const run = promisify(execFile);
  if (process.platform === 'win32') {
    const script = 'Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,Name,KernelModeTime,UserModeTime,WorkingSetSize | ForEach-Object { "$($_.ProcessId)|$($_.ParentProcessId)|$($_.CreationDate.Ticks)|$($_.Name)|$(($_.KernelModeTime+$_.UserModeTime)/1e7)|$($_.WorkingSetSize/1MB)" }';
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { maxBuffer: 1e7, windowsHide: true });
    return stdout.trim().split(/\r?\n/).map((line) => line.split('|')).map(([pid, parent, start, name, cpu, memory]) => ({ pid: Number(pid), parent: Number(parent), key: `${pid}@${start}`, name: name ?? '', cpuSeconds: Number(cpu), memoryMb: Number(memory) }));
  }
  const { stdout } = await run('ps', ['-axo', 'pid=,ppid=,rss=,lstart=,comm='], { maxBuffer: 1e7 });
  return stdout.trim().split('\n').map((line) => line.trim().split(/\s+/)).map(([pid, parent, rss, ...rest]) => ({ pid: Number(pid), parent: Number(parent), key: `${pid}@${rest.slice(0, 5).join(' ')}`, name: rest.slice(5).join(' '), cpuSeconds: 0, memoryMb: Number(rss) / 1024 }));
}

export function descendants(all: ProcessInfo[], root: number): ProcessInfo[] {
  const children = all.filter((item) => item.parent === root && item.pid !== root);
  return children.flatMap((child) => [child, ...descendants(all, child.pid)]);
}
