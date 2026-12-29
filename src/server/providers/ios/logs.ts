import type { ConsoleEntry } from '../../../shared/protocol.ts';

export interface LogLine { level: ConsoleEntry['level']; text: string; source: string; time: number }

const LEVELS: Record<string, ConsoleEntry['level']> = { Default: 'log', Info: 'info', Debug: 'debug', Error: 'error', Fault: 'error' };

/** The arguments that show the log of one app only. */
export function logArguments(udid: string, executable: string): string[] {
  return ['simctl', 'spawn', udid, 'log', 'stream', '--style', 'ndjson', '--level', 'debug', '--predicate', `processImagePath ENDSWITH ${JSON.stringify(`.app/${executable}`)}`];
}

/** Reads one line of the iPhone's log. Messages by Apple's own code are left out, except errors. */
export function parseLogLine(line: string): LogLine | null {
  if (!line.startsWith('{')) return null;
  let entry: Record<string, unknown>;
  try { entry = JSON.parse(line) as Record<string, unknown>; } catch { return null; }
  if (entry.eventType !== 'logEvent' || typeof entry.eventMessage !== 'string') return null;
  const level = LEVELS[String(entry.messageType)] ?? 'log';
  if (!String(entry.senderImagePath ?? '').includes('.app/') && level !== 'error') return null;
  const time = Date.parse(String(entry.timestamp).replace(' ', 'T').replace(/([+-]\d\d)(\d\d)$/, '$1:$2'));
  return { level, text: entry.eventMessage, source: String(entry.category || entry.subsystem || ''), time: Number.isNaN(time) ? Date.now() : time };
}

/** The reason that an app printed just before it stopped, or an empty string. */
export function printedReason(lines: string[]): string {
  return lines.findLast((line) => /fatal error|terminating app due to|precondition failed|assertion failed/i.test(line)) ?? '';
}

export interface CrashReport { path: string; reason: string }

/** Reports name the simulator in the app's path, but macOS sometimes shortens that path. */
export function couldBeFrom(appPath: string, udid: string): boolean {
  const named = /\/Devices\/([\dA-F-]{36})\//i.exec(appPath)?.[1];
  return !named || named.toLowerCase() === udid.toLowerCase();
}

/** Reads a crash report: one line with a summary, then the details. */
export function parseCrashReport(text: string): CrashReport | null {
  try {
    const details = JSON.parse(text.slice(text.indexOf('\n') + 1)) as {
      procPath?: string; exception?: { type?: string; signal?: string }; termination?: { indicator?: string };
      asi?: Record<string, string[]>; faultingThread?: number; threads?: { frames?: { symbol?: string; sourceFile?: string; sourceLine?: number }[] }[];
    };
    const messages = Object.values(details.asi ?? {}).flat();
    const frame = details.threads?.[details.faultingThread ?? 0]?.frames?.find((item) => item.sourceFile || item.symbol);
    const place = frame && (frame.sourceFile ? `${frame.sourceFile}:${frame.sourceLine ?? '?'}` : frame.symbol);
    const kind = [details.exception?.type, details.exception?.signal].filter(Boolean).join(', ');
    return { path: details.procPath ?? '', reason: [...messages, details.termination?.indicator, kind, place && `in ${place}`].filter(Boolean).join('. ') };
  } catch {
    return null;
  }
}
