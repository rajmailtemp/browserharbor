import type { ConsoleEntry } from '../../../shared/protocol.ts';

export interface LogLine { time: number; uid: string; pid: string; level: ConsoleEntry['level']; tag: string; text: string }

/** What `logcat` must be asked for so that `parseLogLine` understands it. */
export const LOGCAT_COMMAND = 'logcat -b main,crash,system -v threadtime -v uid -v epoch -T 1';

const LEVELS: Record<string, ConsoleEntry['level']> = { V: 'debug', D: 'debug', I: 'info', W: 'warning', E: 'error', F: 'error' };
//                          time          uid       pid     tid    level    tag       text
const LINE = /^\s*(\d+)\.(\d{3})\s+(\S+)\s+(\d+)\s+\d+\s+([VDIWEF])\s+(.*?)\s*: ?(.*)$/;

export function parseLogLine(line: string): LogLine | null {
  const match = LINE.exec(line);
  if (!match) return null;
  const [, seconds, millis, uid, pid, level, tag, text] = match as unknown as string[];
  return { time: Number(seconds) * 1000 + Number(millis), uid: uid!, pid: pid!, level: LEVELS[level!]!, tag: tag!, text: text! };
}
