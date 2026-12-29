import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, type KeyObject } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

/**
 * How two computers find each other. The hub shows its link key, which is not a secret. The other
 * computer answers with a link code that contains its address and token, encrypted so that only this
 * hub can read it. The code may therefore appear in places other people can see, such as a build log.
 */
export const LinkTarget = z.object({
  name: z.string().min(1).max(60),
  // The token travels to this address, so without encryption it may only stay on this computer.
  url: z.url({ protocol: /^https?$/ }).max(300).refine((url) => url.startsWith('https:') || new URL(url).hostname === '127.0.0.1'),
  token: z.string().min(32).max(200),
});
export type LinkTarget = z.infer<typeof LinkTarget>;

const PREFIX = 'bh1.';
const KEY = /^[\w-]{43}$/;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

const publicKeyFrom = (x: string) => createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x }, format: 'jwk' });
const rawPublicKey = (key: KeyObject) => createPublicKey(key).export({ format: 'jwk' }).x!;

/** Both sides get the same secret from their own private key and the other's public key. */
function sharedSecret(own: KeyObject, other: string, hub: string, sender: string): Buffer {
  const secret = diffieHellman({ privateKey: own, publicKey: publicKeyFrom(other) });
  return Buffer.from(hkdfSync('sha256', secret, Buffer.from(hub + sender), 'browserharbor link', KEY_BYTES));
}

export function isLinkKey(text: string): boolean { return KEY.test(text); }

export function writeLinkCode(target: LinkTarget, linkKey: string): string {
  if (!isLinkKey(linkKey)) throw new Error('This is not a BrowserHarbor link key.');
  const { privateKey } = generateKeyPairSync('x25519');
  const sender = rawPublicKey(privateKey);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', sharedSecret(privateKey, linkKey, linkKey, sender), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(target)), cipher.final()]);
  return PREFIX + Buffer.concat([Buffer.from(sender, 'base64url'), iv, cipher.getAuthTag(), data]).toString('base64url');
}

/** This hub's own key pair. It is made once and stays on this computer. */
export class LinkIdentity {
  readonly #privateKey: KeyObject;
  /** Give this to the other computer. It is not a secret. */
  readonly key: string;

  constructor(home: string) {
    const file = path.join(home, 'link-key.pem');
    if (!existsSync(file)) writeFileSync(file, generateKeyPairSync('x25519').privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    this.#privateKey = createPrivateKey(readFileSync(file));
    this.key = rawPublicKey(this.#privateKey);
  }

  /** Returns null when the code is damaged or was made for another hub. */
  read(code: string): LinkTarget | null {
    const text = code.replace(/\s+/g, '');
    if (!text.startsWith(PREFIX)) return null;
    const bytes = Buffer.from(text.slice(PREFIX.length), 'base64url');
    if (bytes.length <= KEY_BYTES + IV_BYTES + TAG_BYTES) return null;
    try {
      const sender = bytes.subarray(0, KEY_BYTES).toString('base64url');
      const iv = bytes.subarray(KEY_BYTES, KEY_BYTES + IV_BYTES);
      const data = bytes.subarray(KEY_BYTES + IV_BYTES + TAG_BYTES);
      const decipher = createDecipheriv('aes-256-gcm', sharedSecret(this.#privateKey, sender, this.key, sender), iv);
      decipher.setAuthTag(bytes.subarray(KEY_BYTES + IV_BYTES, KEY_BYTES + IV_BYTES + TAG_BYTES));
      return LinkTarget.parse(JSON.parse(Buffer.concat([decipher.update(data), decipher.final()]).toString()));
    } catch {
      return null;
    }
  }
}
