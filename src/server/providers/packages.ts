import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { chmod, mkdir, mkdtemp, rename, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { text } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import yauzl, { type Entry, type ZipFile } from 'yauzl';

/** A file with an exact address and checksum, written as "sha256:..." or "sha1:...". */
export interface Package { url: string; size: number; hash: string }

/** Downloads a package, checks it, and unpacks it. The folder only appears when everything is complete. */
export async function installPackage(source: Package, folder: string, signal: AbortSignal, onBytes: (count: number) => void): Promise<void> {
  await mkdir(path.dirname(folder), { recursive: true });
  const work = await mkdtemp(`${folder}-part-`);
  try {
    const file = path.join(work, 'package.zip');
    const response = await fetch(source.url, { signal });
    if (!response.ok || !response.body) throw new Error(`The download server answered ${response.status}.`);
    const [algorithm = '', expected] = source.hash.split(':');
    const hash = createHash(algorithm);
    const count = new Transform({ transform(chunk: Buffer, _encoding, next) { hash.update(chunk); onBytes(chunk.length); next(null, chunk); } });
    await pipeline(Readable.fromWeb(response.body as never), count, createWriteStream(file), { signal });
    if (hash.digest('hex') !== expected) throw new Error('The downloaded file is damaged. Try again.');

    const unpacked = path.join(work, 'files');
    const top = await unzip(file, unpacked, signal);
    await rm(folder, { recursive: true, force: true });
    await rename(path.join(unpacked, top), folder);
  } finally {
    await rm(work, { recursive: true, force: true, maxRetries: 5 });
  }
}

/** Unpacks a zip file and returns the name of its single top folder. */
export async function unzip(file: string, folder: string, signal: AbortSignal): Promise<string> {
  const zip = await promisify<string, yauzl.Options, ZipFile>(yauzl.open)(file, { lazyEntries: true });
  const open = promisify<Entry, Readable>(zip.openReadStream.bind(zip) as never);
  let top = '';
  try {
    for await (const entry of entries(zip)) {
      signal.throwIfAborted();
      top ||= entry.fileName.split('/')[0]!;
      const target = path.join(folder, entry.fileName);
      if (!target.startsWith(folder + path.sep)) throw new Error('The package has a file outside its folder.');
      if (entry.fileName.endsWith('/')) { await mkdir(target, { recursive: true }); continue; }
      await mkdir(path.dirname(target), { recursive: true });
      const mode = entry.externalFileAttributes >>> 16;
      if ((mode & 0o170000) === 0o120000) { await symlink(await text(await open(entry)), target); continue; }
      await pipeline(await open(entry), createWriteStream(target), { signal });
      if (mode & 0o111) await chmod(target, 0o755);
    }
    return top;
  } finally {
    zip.close();
  }
}

async function* entries(zip: ZipFile): AsyncGenerator<Entry> {
  for (;;) {
    const entry = await new Promise<Entry | null>((resolve, reject) => {
      const done = (value: Entry | null) => { zip.off('entry', done); zip.off('end', end); zip.off('error', reject); resolve(value); };
      const end = () => done(null);
      zip.on('entry', done);
      zip.on('end', end);
      zip.once('error', reject);
      zip.readEntry();
    });
    if (!entry) return;
    yield entry;
  }
}
