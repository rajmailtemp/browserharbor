import { connect, type Socket } from 'node:net';
import type { Readable } from 'node:stream';

/** Android's own debugging service, which runs on this computer and talks to phones and emulators. */
const HOST = '127.0.0.1';
const CONNECT_MS = 3000;
const PUSH_CHUNK = 64 * 1024;

export interface AdbDevice { serial: string; state: string; model: string }
export interface ShellResult { stdout: Buffer; stderr: string; code: number }

export class AdbError extends Error {}

/**
 * Speaks to the adb server directly. One connection takes a few milliseconds,
 * while starting the adb program for every action would take a hundred.
 */
export class AdbClient {
  readonly port: number;
  constructor(port: number) { this.port = port; }

  /** Whether an adb server is answering. */
  async running(): Promise<boolean> {
    try { return (await this.#ask('host:version')).length > 0; } catch { return false; }
  }

  async devices(): Promise<AdbDevice[]> {
    return parseDevices(await this.#ask('host:devices-l'));
  }

  /** Makes a phone in the network trust this computer. The phone shows the address and the code. */
  pair(address: string, code: string): Promise<string> { return this.#ask(`host:pair:${code}:${address}`); }
  connect(address: string): Promise<string> { return this.#ask(`host:connect:${address}`); }

  /** Opens a service on a device, for example `localabstract:name` or `exec:command`. */
  async open(serial: string, service: string): Promise<Socket> {
    const socket = await this.#dial();
    try {
      await request(socket, `host:transport:${serial}`);
      await request(socket, service);
      return socket;
    } catch (error) {
      socket.destroy();
      throw error;
    }
  }

  /** Runs a command on the device. Build the command with `quote` for anything that is not fixed text. */
  async shell(serial: string, command: string, timeoutMs = 20_000): Promise<ShellResult> {
    const socket = await this.open(serial, `shell,v2,raw:${command}`);
    const timer = setTimeout(() => socket.destroy(new AdbError('The device took too long to answer.')), timeoutMs);
    const parts: Record<number, Buffer[]> = { 1: [], 2: [] };
    try {
      for (;;) {
        const head = await readExactly(socket, 5);
        const body = await readExactly(socket, head.readUInt32LE(1));
        if (head[0] === 3) return { stdout: Buffer.concat(parts[1]!), stderr: Buffer.concat(parts[2]!).toString().trim(), code: body[0] ?? 0 };
        parts[head[0]!]?.push(body);
      }
    } finally {
      clearTimeout(timer);
      socket.destroy();
    }
  }

  /** Runs a command and returns its text. Fails when the command fails. */
  async text(serial: string, command: string, timeoutMs?: number): Promise<string> {
    const { stdout, stderr, code } = await this.shell(serial, command, timeoutMs);
    const output = stdout.toString().trim();
    if (code !== 0) throw new AdbError(stderr || output || `The command stopped with code ${code}.`);
    return output;
  }

  /** Copies a file to the device. */
  async push(serial: string, content: Readable, remotePath: string): Promise<void> {
    const socket = await this.open(serial, 'sync:');
    try {
      const packet = (id: string, data: Buffer | number) => {
        const head = Buffer.alloc(8);
        head.write(id, 0, 'latin1');
        head.writeUInt32LE(typeof data === 'number' ? data : data.length, 4);
        return typeof data === 'number' ? head : Buffer.concat([head, data]);
      };
      const write = (data: Buffer) => new Promise<void>((resolve, reject) => socket.write(data, (error) => (error ? reject(error) : resolve())));
      await write(packet('SEND', Buffer.from(`${remotePath},33188`)));
      for await (const chunk of content as AsyncIterable<Buffer>) {
        for (let at = 0; at < chunk.length; at += PUSH_CHUNK) await write(packet('DATA', chunk.subarray(at, at + PUSH_CHUNK)));
      }
      await write(packet('DONE', Math.floor(Date.now() / 1000)));
      const answer = await readExactly(socket, 8);
      if (answer.toString('latin1', 0, 4) !== 'OKAY') throw new AdbError((await readExactly(socket, answer.readUInt32LE(4))).toString());
    } finally {
      socket.destroy();
    }
  }

  /** Sends a command to an emulator's own console, for example `geo fix 72.8 18.9`. */
  async console(serial: string, command: string): Promise<string> {
    const port = /^emulator-(\d+)$/.exec(serial)?.[1];
    if (!port) throw new AdbError('Only emulators have a console.');
    const { stdout } = await emulatorConsole(Number(port), command);
    return stdout;
  }

  async #ask(service: string): Promise<string> {
    const socket = await this.#dial();
    try {
      await request(socket, service);
      return (await readExactly(socket, parseInt((await readExactly(socket, 4)).toString(), 16))).toString();
    } finally {
      socket.destroy();
    }
  }

  #dial(): Promise<Socket> { return dial(this.port); }
}

function dial(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: HOST, port, noDelay: true });
    const timer = setTimeout(() => socket.destroy(new AdbError('adb is not answering.')), CONNECT_MS);
    socket.once('error', (error) => { clearTimeout(timer); reject(error); });
    socket.once('connect', () => {
      clearTimeout(timer);
      // Errors after this point reach whoever is reading; this only stops them from ending the program.
      socket.on('error', () => undefined);
      resolve(socket);
    });
  });
}

async function request(socket: Socket, service: string): Promise<void> {
  const text = Buffer.from(service);
  socket.write(Buffer.concat([Buffer.from(text.length.toString(16).padStart(4, '0')), text]));
  if ((await readExactly(socket, 4)).toString() === 'OKAY') return;
  throw new AdbError((await readExactly(socket, parseInt((await readExactly(socket, 4)).toString(), 16))).toString());
}

/**
 * Waits for exactly this many bytes. Fails if the stream ends first.
 * It takes whatever has arrived before waiting: asking a stream for more than it holds makes it
 * announce the same data again and again, which would stop the whole program.
 */
export async function readExactly(stream: Readable, size: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let missing = size;
  while (missing > 0) {
    const part = stream.read(Math.min(missing, stream.readableLength) || undefined) as Buffer | null;
    if (part) {
      parts.push(part);
      missing -= part.length;
    } else if (stream.readableEnded || stream.destroyed) throw stream.errored ?? new AdbError('The connection to the device was closed.');
    else await somethingNew(stream);
  }
  return parts.length === 1 ? parts[0]! : Buffer.concat(parts);
}

function somethingNew(stream: Readable): Promise<void> {
  const names = ['readable', 'end', 'close', 'error'];
  return new Promise((resolve) => {
    const done = () => {
      for (const name of names) stream.off(name, done);
      resolve();
    };
    for (const name of names) stream.on(name, done);
  });
}

export function parseDevices(text: string): AdbDevice[] {
  return text.split('\n').filter((line) => line.trim()).map((line) => {
    // The serial number can contain spaces for some network devices, but the state never does.
    const [, serial = '', state = ''] = /^(.*?)\s+(device|offline|unauthorized|authorizing|connecting|recovery|sideload|bootloader|no permissions|\w+)\b/.exec(line) ?? [];
    return { serial, state, model: (/ model:(\S+)/.exec(line)?.[1] ?? '').replaceAll('_', ' ') };
  }).filter((device) => device.serial);
}

/** Makes any text safe as one argument of a command on the device. */
export function quote(text: string): string {
  return `'${text.replaceAll('\0', '').replaceAll("'", `'\\''`)}'`;
}

/** The emulator console asks for a token that only this computer's user can read. */
async function emulatorConsole(port: number, command: string): Promise<{ stdout: string }> {
  const { readFile } = await import('node:fs/promises');
  const { homedir } = await import('node:os');
  const socket = await dial(port);
  try {
    let text = '';
    const answer = async (): Promise<string> => {
      for (;;) {
        const end = /^(OK|KO.*)\r?\n/m.exec(text);
        if (end) {
          const before = text.slice(0, end.index);
          text = text.slice(end.index + end[0].length);
          if (end[1]!.startsWith('KO')) throw new AdbError(end[1]!.slice(3).trim() || 'The emulator refused the command.');
          return before.trim();
        }
        text += (await nextChunk(socket)).toString();
      }
    };
    const greeting = await answer();
    const tokenFile = /'([^']+emulator_console_auth_token)'/.exec(greeting)?.[1] ?? `${homedir()}/.emulator_console_auth_token`;
    if (greeting.includes('Authentication required')) {
      socket.write(`auth ${(await readFile(tokenFile, 'utf8')).trim()}\n`);
      await answer();
    }
    socket.write(`${command.replace(/[\r\n]/g, ' ')}\n`);
    return { stdout: await answer() };
  } finally {
    socket.destroy();
  }
}

async function nextChunk(socket: Socket): Promise<Buffer> {
  const first = await readExactly(socket, 1);
  const rest = socket.read() as Buffer | null;
  return rest ? Buffer.concat([first, rest]) : first;
}
