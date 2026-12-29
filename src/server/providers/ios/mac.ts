import { execFile } from 'node:child_process';

const DEFAULT_MS = 60_000;

/** Runs a program that belongs to macOS or Xcode and returns what it prints. */
export function mac(file: string, args: string[], timeoutMs = DEFAULT_MS): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (!error) return resolve(stdout);
      const reason = stderr.trim().split('\n').filter((line) => line.trim()).slice(0, 3).join(' ');
      reject(new Error(error.killed ? `${args[0]} ${args[1] ?? ''} took too long.` : reason || error.message, { cause: error }));
    });
  });
}

/** Apple's program that controls simulators. */
export const simctl = (args: string[], timeoutMs?: number): Promise<string> => mac('xcrun', ['simctl', ...args], timeoutMs);
