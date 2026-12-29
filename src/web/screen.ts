import { FRAME_HEADER_BYTES, FrameKind } from '../shared/protocol.ts';

export interface ScreenEvents {
  /** A frame is on the screen, or was skipped, so the server may send another. */
  done(seq: number): void;
  shown(): void;
  /** Decoding stopped, so a frame that needs no earlier ones must come next. */
  broken(): void;
  /** This browser cannot show video from phones. */
  unsupported(): void;
}

/** Draws what a session sends, single pictures or video, on a canvas that has the size of the remote screen. */
export class Screen {
  readonly #canvas: () => HTMLCanvasElement | null;
  readonly #events: ScreenEvents;
  #next: ArrayBuffer | null = null;
  #drawing = false;
  #closed = false;
  #decoder: VideoDecoder | null = null;
  #waiting: { seq: number; width: number; height: number }[] = [];
  #time = 0;

  constructor(canvas: () => HTMLCanvasElement | null, events: ScreenEvents) {
    this.#canvas = canvas;
    this.#events = events;
  }

  receive(packet: ArrayBuffer): void {
    const header = new DataView(packet);
    if (header.getUint8(8) === FrameKind.picture) {
      // Only the newest picture matters.
      this.#next = packet;
      return void this.#pictures();
    }
    this.#video({ seq: header.getUint32(0), width: header.getUint16(4), height: header.getUint16(6) }, header.getUint8(8) === FrameKind.videoKey, new Uint8Array(packet, FRAME_HEADER_BYTES));
  }

  close(): void {
    this.#closed = true;
    if (this.#decoder?.state === 'configured' || this.#decoder?.state === 'unconfigured') this.#decoder.close();
  }

  async #pictures(): Promise<void> {
    if (this.#drawing) return;
    this.#drawing = true;
    while (this.#next && !this.#closed) {
      const packet: ArrayBuffer = this.#next;
      this.#next = null;
      const header = new DataView(packet);
      try {
        const picture = await createImageBitmap(new Blob([new Uint8Array(packet, FRAME_HEADER_BYTES)], { type: 'image/jpeg' }));
        this.#paint(picture, header.getUint16(4), header.getUint16(6));
        picture.close();
      } catch { /* A damaged picture is skipped; the next one replaces it. */ }
      this.#events.done(header.getUint32(0));
    }
    this.#drawing = false;
  }

  #video(frame: { seq: number; width: number; height: number }, key: boolean, data: Uint8Array<ArrayBuffer>): void {
    if (typeof VideoDecoder === 'undefined') { this.#events.unsupported(); return this.#events.done(frame.seq); }
    // Every key frame starts afresh: the phone may have been turned, or frames may have been left out.
    if (key) this.#restart(codecOf(data));
    if (this.#decoder?.state !== 'configured') return this.#events.done(frame.seq);
    this.#waiting.push(frame);
    this.#decoder.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: this.#time++, data }));
  }

  #restart(codec: string): void {
    this.close();
    this.#closed = false;
    for (const frame of this.#waiting.splice(0)) this.#events.done(frame.seq);
    const waiting = this.#waiting = [];
    const decoder = new VideoDecoder({
      output: (picture) => {
        const frame = (waiting as { seq: number; width: number; height: number }[]).shift();
        if (frame && decoder === this.#decoder) {
          this.#paint(picture, frame.width, frame.height);
          this.#events.done(frame.seq);
        }
        picture.close();
      },
      error: (error) => {
        if (decoder !== this.#decoder) return;
        if (error.name === 'NotSupportedError') this.#events.unsupported();
        else this.#events.broken();
        for (const frame of (waiting as { seq: number }[]).splice(0)) this.#events.done(frame.seq);
      },
    });
    this.#decoder = decoder;
    decoder.configure({ codec, optimizeForLatency: true });
  }

  #paint(picture: CanvasImageSource, width: number, height: number): void {
    const canvas = this.#canvas();
    if (!canvas || this.#closed) return;
    // The canvas uses the remote screen's own size, so pointer positions need no knowledge of picture quality.
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    canvas.getContext('2d', { alpha: false })?.drawImage(picture, 0, 0, width, height);
    this.#events.shown();
  }
}

/** The video says itself which kind of H.264 it is, in the first bytes of its settings. */
export function codecOf(data: Uint8Array): string {
  for (let at = 0; at + 7 < data.length; at++) {
    if (data[at] === 0 && data[at + 1] === 0 && data[at + 2] === 1 && (data[at + 3]! & 0x1f) === 7) {
      return `avc1.${[...data.subarray(at + 4, at + 7)].map((value) => value.toString(16).padStart(2, '0')).join('')}`;
    }
  }
  return 'avc1.42c028';
}
