/**
 * Runs beside BrowserHarbor and starts one emulator. When BrowserHarbor closes the connection, or
 * stops in any way, this stops the emulator too. Without it, a crash would leave a phone running.
 */
import { execFile, spawn } from 'node:child_process';
import { openSync } from 'node:fs';
import { setTimeout as wait } from 'node:timers/promises';
import { AdbClient } from './adb.ts';

const { file, args, port, log } = JSON.parse(process.argv[2]!) as { file: string; args: string[]; port: number; log: string };
const output = openSync(log, 'w');
const emulator = spawn(file, args, { stdio: ['ignore', output, output], windowsHide: true });
const gone = new Promise<void>((resolve) => { emulator.on('exit', () => resolve()); emulator.on('error', () => resolve()); });

let stopping = false;
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  // Ask first, so that the emulator deletes its temporary files.
  await Promise.race([new AdbClient(0).console(`emulator-${port}`, 'kill').catch(() => undefined), wait(2000)]);
  await Promise.race([gone, wait(3000)]);
  if (emulator.exitCode === null && emulator.pid) {
    if (process.platform === 'win32') await new Promise((resolve) => execFile('taskkill', ['/PID', String(emulator.pid), '/T', '/F'], { windowsHide: true }, resolve));
    else emulator.kill('SIGKILL');
  }
  process.exit(0);
}

process.stdin.on('end', () => void stop()).on('error', () => void stop()).resume();
// BrowserHarbor cleans the phone first and then closes the connection, so a signal must not get in between.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => undefined);
void gone.then(() => { if (!stopping) process.exit(1); });
