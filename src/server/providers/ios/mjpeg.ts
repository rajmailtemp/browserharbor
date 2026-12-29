import http from 'node:http';

const RETRY_MS = 500;
const HEADER = /Content-Length: (\d+)\r\n\r\n/i;
const MAX_HEADER = 1024;

/** Splits a stream of JPEG pictures into single ones. */
export class PictureSplitter {
  #rest: Buffer = Buffer.alloc(0);
  #wanted = -1;
  readonly #onPicture: (picture: Buffer) => void;
  constructor(onPicture: (picture: Buffer) => void) { this.#onPicture = onPicture; }

  push(chunk: Buffer): void {
    this.#rest = this.#rest.length ? Buffer.concat([this.#rest, chunk]) : chunk;
    for (;;) {
      if (this.#wanted < 0) {
        const head = this.#rest.subarray(0, MAX_HEADER).toString('latin1');
        const match = HEADER.exec(head);
        if (!match) {
          if (this.#rest.length >= MAX_HEADER) throw new Error('This is not a picture stream.');
          return;
        }
        this.#wanted = Number(match[1]);
        this.#rest = this.#rest.subarray(match.index + match[0].length);
      }
      if (this.#rest.length < this.#wanted) return;
      const picture = this.#rest.subarray(0, this.#wanted);
      this.#rest = this.#rest.subarray(this.#wanted);
      this.#wanted = -1;
      this.#onPicture(picture);
    }
  }
}

/** Reads the size from a JPEG's start-of-frame marker. */
export function jpegSize(data: Buffer): { width: number; height: number } | null {
  if (data.length < 4 || data.readUInt16BE(0) !== 0xffd8) return null;
  let at = 2;
  while (at + 9 <= data.length) {
    if (data[at] !== 0xff) return null;
    const marker = data[at + 1]!;
    if (marker === 0xff) { at++; continue; }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: data.readUInt16BE(at + 5), width: data.readUInt16BE(at + 7) };
    at += 2 + data.readUInt16BE(at + 2);
  }
  return null;
}

/** Follows a picture stream until it is stopped, connecting again if it breaks. */
export function watchPictures(port: number, onPicture: (picture: Buffer) => void): () => void {
  let stopped = false;
  let request: http.ClientRequest | undefined;
  let timer: NodeJS.Timeout | undefined;
  const connect = () => {
    if (stopped) return;
    let over = false;
    const again = () => {
      if (over || stopped) return;
      over = true;
      request?.destroy();
      timer = setTimeout(connect, RETRY_MS);
    };
    request = http.get({ host: '127.0.0.1', port, agent: false }, (response) => {
      const splitter = new PictureSplitter((picture) => { if (!stopped) onPicture(picture); });
      response.on('data', (chunk: Buffer) => { try { splitter.push(chunk); } catch { again(); } });
      response.on('close', again);
      response.on('error', again);
    });
    request.on('error', again);
  };
  connect();
  return () => {
    stopped = true;
    clearTimeout(timer);
    request?.destroy();
  };
}
