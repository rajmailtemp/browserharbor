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
