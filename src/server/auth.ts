import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import path from 'node:path';
import type { Actor } from './store.ts';

/** The live connection cannot send an Authorization header, so the token travels as a subprotocol. */
export const WS_PROTOCOL = 'browserharbor';
export const WS_TOKEN_PREFIX = 'token.';

export function loadToken(home: string): string {
  const file = path.join(home, 'token');
  if (existsSync(file)) {
    const saved = readFileSync(file, 'utf8').trim();
    if (saved.length >= 32) return saved;
  }
  const token = randomBytes(32).toString('base64url');
  writeFileSync(file, `${token}\n`, { mode: 0o600 });
  return token;
}

export class Auth {
  readonly #token: string;
  readonly #actor: Actor;
  constructor(token: string, actor: Actor) {
    this.#token = token;
    this.#actor = actor;
  }

  /** The user behind a token, or null. Phase 1 has one user; accounts arrive in phase 3. */
  actorFor(token: string | undefined): Actor | null {
    if (!token) return null;
    const digest = (value: string) => createHash('sha256').update(value).digest();
    return timingSafeEqual(digest(token), digest(this.#token)) ? this.#actor : null;
  }

  actorForRequest(request: IncomingMessage): Actor | null {
    const header = request.headers.authorization;
    return this.actorFor(header?.startsWith('Bearer ') ? header.slice(7) : undefined);
  }

  actorForSocket(request: IncomingMessage): Actor | null {
    const offered = (request.headers['sec-websocket-protocol'] ?? '').split(',').map((part) => part.trim());
    return this.actorFor(offered.find((part) => part.startsWith(WS_TOKEN_PREFIX))?.slice(WS_TOKEN_PREFIX.length));
  }
}

const LOCAL_NAMES = new Set(['127.0.0.1', 'localhost']);

/** Rejects requests that reached this computer through another site's name (DNS rebinding). */
export function isLocalHost(request: IncomingMessage): boolean {
  const host = request.headers.host;
  return !!host && URL.canParse(`http://${host}`) && LOCAL_NAMES.has(new URL(`http://${host}`).hostname);
}

/** Browsers always send Origin on live connections. Tools that are not browsers may leave it out. */
export function isOwnOrigin(request: IncomingMessage): boolean {
  const origin = request.headers.origin;
  if (origin === undefined) return true;
  return isLocalHost(request) && origin === `http://${request.headers.host}`;
}
