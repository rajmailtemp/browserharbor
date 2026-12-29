import http from 'node:http';
import { connect, isIP, type AddressInfo, type Socket } from 'node:net';
import { Transform, type Duplex, type TransformCallback } from 'node:stream';
import type { ConnectionSpeed } from '../../../shared/protocol.ts';

interface Limits { downKbps: number; upKbps: number; delayMs: number }

/** Typical values, close to the ones browsers use for the same names. */
export const SPEEDS: Record<ConnectionSpeed, Limits> = {
  full: { downKbps: 1_000_000, upKbps: 1_000_000, delayMs: 0 },
  offline: { downKbps: 0, upKbps: 0, delayMs: 0 },
  '4g': { downKbps: 9000, upKbps: 1500, delayMs: 60 },
  '3g': { downKbps: 1500, upKbps: 750, delayMs: 150 },
  '2g': { downKbps: 250, upKbps: 50, delayMs: 300 },
};
const SLICE_MS = 50;
const HOP_HEADERS = ['proxy-connection', 'proxy-authorization', 'connection', 'keep-alive'];
/** How an emulator names the computer it runs on. */
const EMULATOR_HOST = '10.0.2.2';

/** One direction of the connection. All transfers of the phone share it, as they would share a mast. */
class Lane {
  free = 0;
  kbps = 0;
  delayMs = 0;
}

/**
 * A web proxy that gives the phone a slow connection. It works on emulators and real phones,
 * for apps that follow the phone's proxy setting. Nothing that passes is stored or logged.
 */
export class SlowProxy {
  readonly #down = new Lane();
  readonly #up = new Lane();
  readonly #sockets = new Set<Duplex>();
  readonly #server: http.Server;
  readonly #emulator: boolean;
  #offline = false;

  private constructor(emulator: boolean) {
    this.#emulator = emulator;
    this.#server = http.createServer((request, response) => this.#plain(request, response));
    this.#server.on('connect', (request, socket, head) => this.#tunnel(request, socket, head));
    this.#server.on('connection', (socket) => {
      this.#track(socket);
      if (this.#offline) socket.destroy();
    });
  }

  static async start(emulator: boolean): Promise<SlowProxy> {
    const proxy = new SlowProxy(emulator);
    await new Promise<void>((resolve, reject) => {
      proxy.#server.once('error', reject);
      proxy.#server.listen(0, '127.0.0.1', resolve);
    });
    return proxy;
  }

  get port(): number { return (this.#server.address() as AddressInfo).port; }

  /**
   * Changes the speed and cuts every open connection, because apps keep connections and reuse them.
   * Apps also need a moment to notice that the phone's proxy setting has changed. Until then they still
   * come here, so "offline" and "full" must work here as well.
   */
  set speed(speed: ConnectionSpeed) {
    this.#offline = speed === 'offline';
    this.#cut();
    const { downKbps, upKbps, delayMs } = SPEEDS[speed];
    Object.assign(this.#down, { kbps: downKbps, delayMs: delayMs / 2, free: 0 });
    Object.assign(this.#up, { kbps: upKbps, delayMs: delayMs / 2, free: 0 });
  }

  #cut(): void {
    for (const socket of this.#sockets) socket.destroy();
  }

  close(): void {
    this.#server.close();
    this.#cut();
  }

  #track(socket: Duplex): void {
    this.#sockets.add(socket);
    socket.on('close', () => this.#sockets.delete(socket));
    socket.on('error', () => socket.destroy());
  }

  /** The real place behind a host name, or null when the phone must not reach it through this computer. */
  #target(host: string): string | null {
    const name = host.replace(/^\[|\]$/g, '').toLowerCase();
    if (name === EMULATOR_HOST && this.#emulator) return '127.0.0.1';
    // To the app these names mean the phone. Here they would open this computer's private services.
    if (name === 'localhost' || name.endsWith('.localhost') || name === '::1' || name === '::' || name === '0.0.0.0') return null;
    return isIP(name) === 4 && name.startsWith('127.') ? null : name;
  }

  #plain(request: http.IncomingMessage, response: http.ServerResponse): void {
    const url = URL.canParse(request.url ?? '') ? new URL(request.url!) : null;
    const host = url?.protocol === 'http:' ? this.#target(url.hostname) : null;
    if (!url || !host) return void response.writeHead(403).end();
    const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => !HOP_HEADERS.includes(name)));
    const onward = http.request({ host, port: url.port || 80, method: request.method, path: url.pathname + url.search, headers }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, Object.fromEntries(Object.entries(answer.headers).filter(([name]) => !HOP_HEADERS.includes(name))));
      answer.pipe(slow(this.#down)).pipe(response);
      answer.on('error', () => response.destroy());
    });
    onward.on('error', () => (response.headersSent ? response.destroy() : response.writeHead(502).end()));
    response.on('close', () => onward.destroy());
    request.pipe(slow(this.#up)).pipe(onward);
  }

  #tunnel(request: http.IncomingMessage, phone: Duplex, head: Buffer): void {
    const [, name = '', port = ''] = /^(.*):(\d+)$/.exec(request.url ?? '') ?? [];
    const host = this.#target(name);
    if (!name || !host) return void phone.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    const site: Socket = connect({ host, port: Number(port) });
    this.#track(site);
    site.once('connect', () => {
      phone.write('HTTP/1.1 200 Connection established\r\n\r\n');
      if (head.length) site.write(head);
      phone.pipe(slow(this.#up)).pipe(site);
      site.pipe(slow(this.#down)).pipe(phone);
    });
    phone.on('close', () => site.destroy());
    site.on('close', () => phone.destroy());
  }
}

/** Passes data on at the speed of the lane, and late by its delay. */
function slow(lane: Lane): Transform {
  let waiting = 0;
  let finish: TransformCallback | null = null;
  const bytesPerMs = () => lane.kbps / 8;
  return new Transform({
    transform(chunk: Buffer, _encoding, next) {
      const slice = Math.max(512, Math.floor(bytesPerMs() * SLICE_MS));
      const send = (at: number) => {
        if (this.destroyed) return;
        // Offline: the connection was cut, so what is left of it must not travel on.
        if (lane.kbps === 0) return void this.destroy();
        if (at >= chunk.length) return next();
        const part = chunk.subarray(at, at + slice);
        const now = performance.now();
        lane.free = Math.max(now, lane.free) + part.length / bytesPerMs();
        const pause = lane.free - now;
        waiting++;
        setTimeout(() => {
          waiting--;
          if (!this.destroyed) this.push(part);
          if (waiting === 0) finish?.();
        }, pause + lane.delayMs);
        setTimeout(() => send(at + slice), pause);
      };
      send(0);
    },
    flush(done) {
      if (waiting === 0) done();
      else finish = done;
    },
  });
}
