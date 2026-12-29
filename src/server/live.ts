import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { ClientMessage, FRAME_HEADER_BYTES, FrameKind, type ServerMessage } from '../shared/protocol.ts';
import { isLocalHost, isOwnOrigin, WS_PROTOCOL, type Auth } from './auth.ts';
import type { Frame } from './providers/provider.ts';
import type { SessionManager } from './sessions.ts';
import type { Actor } from './store.ts';

const LIVE_PATH = /^\/api\/sessions\/([\w-]{1,64})\/live$/;
/** Pictures sent but not yet shown. Two keep the picture smooth without building up a delay. */
const FRAMES_IN_FLIGHT = 2;
/** Video frames build on each other, so they cannot be skipped one by one. A viewer this far behind starts again from a key frame. */
const VIDEO_IN_FLIGHT = 20;
/** Caught up again. Not zero: a decoder keeps the last frames until more arrive, so both sides would wait for each other. */
const VIDEO_CAUGHT_UP = 10;

/** Accepts live connections: pictures and events go out, input comes in. */
export class LiveConnections {
  readonly #server = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024, handleProtocols: () => WS_PROTOCOL });
  readonly #auth: Auth;
  readonly #sessions: SessionManager;

  constructor(auth: Auth, sessions: SessionManager) {
    this.#auth = auth;
    this.#sessions = sessions;
  }

  upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer): void => {
    socket.on('error', () => socket.destroy());
    const id = LIVE_PATH.exec((request.url ?? '').split('?')[0]!)?.[1];
    if (!isLocalHost(request) || !isOwnOrigin(request)) return refuse(socket, '403 Forbidden');
    const actor = this.#auth.actorForSocket(request);
    if (!actor) return refuse(socket, '401 Unauthorized');
    if (!id) return refuse(socket, '404 Not Found');
    try {
      if (this.#sessions.get(actor, id).state !== 'running') return refuse(socket, '410 Gone');
    } catch {
      return refuse(socket, '404 Not Found');
    }
    this.#server.handleUpgrade(request, socket, head, (ws) => this.#connect(ws, actor, id));
  };

  close(): void {
    for (const client of this.#server.clients) client.terminate();
    this.#server.close();
  }

  #connect(ws: WebSocket, actor: Actor, id: string): void {
    let sent = 0;
    let shown = 0;
    let waiting: Frame | null = null;
    /** A viewer can only start watching video at a key frame. */
    let needsKey = true;
    let fellBehind = false;

    const write = ({ data, width, height, kind }: Frame) => {
      const packet = Buffer.allocUnsafe(FRAME_HEADER_BYTES + data.length);
      packet.writeUInt32BE(++sent, 0);
      packet.writeUInt16BE(width, 4);
      packet.writeUInt16BE(height, 6);
      packet[8] = kind;
      data.copy(packet, FRAME_HEADER_BYTES);
      ws.send(packet);
    };

    const flush = () => {
      if (!waiting || sent - shown >= FRAMES_IN_FLIGHT || ws.readyState !== ws.OPEN) return;
      const frame = waiting;
      waiting = null;
      write(frame);
    };
    const video = (frame: Frame) => {
      if (ws.readyState !== ws.OPEN) return;
      if (sent - shown >= VIDEO_IN_FLIGHT) { needsKey = fellBehind = true; return; }
      if (needsKey && frame.kind !== FrameKind.videoKey) return;
      needsKey = false;
      write(frame);
    };
    /** Once a slow viewer has caught up, ask for a fresh start. */
    const resume = () => { if (fellBehind && sent - shown <= VIDEO_CAUGHT_UP) { fellBehind = false; this.#sessions.restartVideo(actor, id); } };

    let stopWatching: () => void;
    try {
      stopWatching = this.#sessions.watch(actor, id, {
        message: (message: ServerMessage) => { if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message)); },
        // Only the newest picture is kept, so a slow viewer skips pictures and never falls behind.
        frame: (frame) => {
          if (frame.kind !== FrameKind.picture) return video(frame);
          waiting = frame;
          flush();
        },
        close: () => ws.close(1000, 'ended'),
      });
    } catch {
      return ws.close(1000, 'ended');
    }

    ws.on('close', () => stopWatching());
    ws.on('error', () => ws.terminate());
    ws.on('message', (data, isBinary) => {
      const message = isBinary ? null : parse(data.toString());
      if (!message) return ws.close(1008, 'invalid message');
      if (message.type === 'ack') {
        if (message.seq <= sent) shown = Math.max(shown, message.seq);
        flush();
        return resume();
      }
      if (message.type === 'restartVideo') return this.#sessions.restartVideo(actor, id);
      try {
        this.#sessions.command(actor, id, message);
      } catch {
        ws.close(1000, 'ended');
      }
    });
  }
}

function parse(text: string): ClientMessage | null {
  try {
    return ClientMessage.safeParse(JSON.parse(text)).data ?? null;
  } catch {
    return null;
  }
}

function refuse(socket: Duplex, status: string): void {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
}
