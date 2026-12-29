import { randomInt } from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { Socket } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { FrameKind } from '../../../shared/protocol.ts';
import type { Frame } from '../provider.ts';
import { AdbError, readExactly, type AdbClient } from './adb.ts';

/** The file in third_party and this code belong together: the protocol changes between scrcpy versions. */
const VERSION = '5.2';
const SERVER_FILE = fileURLToPath(new URL(`../../../../third_party/scrcpy/scrcpy-server-v${VERSION}`, import.meta.url));
const H264 = 0x68_32_36_34;
const CONNECT_ATTEMPTS = 100;

const Message = { key: 0, text: 1, touch: 2, scroll: 3, setClipboard: 9, resetVideo: 17 } as const;
const TOUCH = { down: 0, up: 1, move: 2 } as const;
const FINGER = -2n;
/** scrcpy types these itself. Anything else is pasted, because Android has no keys for it. */
const TYPEABLE = /^[\x20-\x7e]*$/;
const MAX_TYPED = 300;

export interface ScrcpyEvents { frame(frame: Frame): void; ended(error?: Error): void }

/** Receives the device's screen as H.264 video, and sends touches and keys. */
export class Scrcpy {
  readonly #video: Socket;
  readonly #control: Socket;
  readonly #events: ScrcpyEvents;
  #size = { width: 0, height: 0 };
  #closed = false;

  private constructor(video: Socket, control: Socket, events: ScrcpyEvents) {
    this.#video = video;
    this.#control = control;
    this.#events = events;
  }

  static async start(adb: AdbClient, serial: string, options: { maxSize: number; bitRate: number }, events: ScrcpyEvents): Promise<Scrcpy> {
    const id = randomInt(1, 0x7fff_ffff).toString(16).padStart(8, '0');
    const remote = `/data/local/tmp/browserharbor-${id}.jar`;
    await adb.push(serial, createReadStream(SERVER_FILE), remote);
    // The server deletes its own file, and puts back the settings it changed even when the connection breaks.
    const server = await adb.open(serial, `shell,v2,raw:CLASSPATH=${remote} app_process / com.genymobile.scrcpy.Server ${VERSION} scid=${id} log_level=warn audio=false tunnel_forward=true send_device_meta=false clipboard_autosync=false stay_awake=true max_size=${options.maxSize} video_bit_rate=${options.bitRate} max_fps=60 min_size_alignment=8 video_codec_options=profile:int=1,level:int=4096`);
    let log = '';
    server.on('data', (chunk: Buffer) => { log = (log + chunk.toString('latin1').replace(/[^\x20-\x7e\n]+/g, ' ')).slice(-1000); });

    let video: Socket | undefined;
    try {
      for (let attempt = 0; !video; attempt++) {
        const socket = await adb.open(serial, `localabstract:scrcpy_${id}`).catch(() => null);
        // One byte shows that the server itself has answered, not only the tunnel.
        if (socket && await readExactly(socket, 1).then(() => true, () => false)) video = socket;
        else {
          socket?.destroy();
          if (attempt >= CONNECT_ATTEMPTS || server.destroyed) throw new AdbError(`The screen of the device could not be shown. ${log.trim()}`);
          await wait(50);
        }
      }
      const control = await adb.open(serial, `localabstract:scrcpy_${id}`);
      if ((await readExactly(video, 4)).readUInt32BE(0) !== H264) throw new AdbError('The device cannot send its screen as H.264 video.');
      const scrcpy = new Scrcpy(video, control, events);
      control.resume();
      void scrcpy.#read();
      return scrcpy;
    } catch (error) {
      video?.destroy();
      server.destroy();
      throw error;
    }
  }

  get size(): { width: number; height: number } { return this.#size; }

  async #read(): Promise<void> {
    let config: Buffer = Buffer.alloc(0);
    try {
      for (;;) {
        const head = await readExactly(this.#video, 12);
        const flags = head[0]!;
        if (flags & 0x80) {
          this.#size = { width: head.readUInt32BE(4), height: head.readUInt32BE(8) };
          continue;
        }
        const data = await readExactly(this.#video, head.readUInt32BE(8));
        if (flags & 0x40) { config = data; continue; }
        const key = (flags & 0x20) !== 0;
        // A key frame carries the settings needed to decode it, so a new viewer can start from any of them.
        this.#events.frame({ ...this.#size, kind: key ? FrameKind.videoKey : FrameKind.videoDelta, data: key ? Buffer.concat([config, data]) : data });
      }
    } catch (error) {
      if (!this.#closed) this.#events.ended(error as Error);
    }
  }

  touch(action: keyof typeof TOUCH, x: number, y: number): void {
    const message = Buffer.alloc(32);
    message[0] = Message.touch;
    message[1] = TOUCH[action];
    message.writeBigInt64BE(FINGER, 2);
    this.#position(message, 10, x, y);
    message.writeUInt16BE(action === 'up' ? 0 : 0xffff, 22);
    this.#send(message);
  }

  /** One step is one notch of a mouse wheel. */
  scroll(x: number, y: number, horizontal: number, vertical: number): void {
    const message = Buffer.alloc(21);
    message[0] = Message.scroll;
    this.#position(message, 1, x, y);
    const fixed = (steps: number) => Math.round(Math.min(0x7fff, Math.max(-0x8000, (steps / 16) * 0x8000)));
    message.writeInt16BE(fixed(horizontal), 13);
    message.writeInt16BE(fixed(vertical), 15);
    this.#send(message);
  }

  key(action: 'down' | 'up', keycode: number, modifiers = 0): void {
    const message = Buffer.alloc(14);
    message[0] = Message.key;
    message[1] = action === 'down' ? 0 : 1;
    message.writeInt32BE(keycode, 2);
    message.writeInt32BE(modifiers, 10);
    this.#send(message);
  }

  press(keycode: number): void {
    this.key('down', keycode);
    this.key('up', keycode);
  }

  /** Types text. Returns true when the device's clipboard was used for it. */
  text(text: string): boolean {
    if (text.length <= MAX_TYPED && TYPEABLE.test(text)) {
      this.#send(withText(Buffer.from([Message.text]), text));
      return false;
    }
    this.setClipboard(text, true);
    return true;
  }

  setClipboard(text: string, paste: boolean): void {
    const head = Buffer.alloc(10);
    head[0] = Message.setClipboard;
    head[9] = paste ? 1 : 0;
    this.#send(withText(head, text));
  }

  /** Asks for a picture that can be shown without any earlier one. */
  restartVideo(): void { this.#send(Buffer.from([Message.resetVideo])); }

  /** Ends the session on the device, which then restores its settings by itself. */
  close(): void {
    this.#closed = true;
    // Finish what was sent, for example the emptied clipboard, before hanging up.
    this.#control.end(() => { this.#control.destroy(); this.#video.destroy(); });
    setTimeout(() => { this.#control.destroy(); this.#video.destroy(); }, 1000).unref();
  }

  #position(message: Buffer, at: number, x: number, y: number): void {
    const { width, height } = this.#size;
    message.writeInt32BE(Math.round(Math.min(width - 1, Math.max(0, x))), at);
    message.writeInt32BE(Math.round(Math.min(height - 1, Math.max(0, y))), at + 4);
    message.writeUInt16BE(width, at + 8);
    message.writeUInt16BE(height, at + 10);
  }

  #send(message: Buffer): void {
    if (this.#control.writable) this.#control.write(message);
  }
}

function withText(head: Buffer, text: string): Buffer {
  const body = Buffer.from(text);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  return Buffer.concat([head, length, body]);
}
