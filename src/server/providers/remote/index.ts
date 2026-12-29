import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { Link, Target } from '../../../shared/protocol.ts';
import { UserError, type ProviderSession, type SessionOutput, type SessionProvider, type StartOptions } from '../provider.ts';
import { LinkedHub } from './hub.ts';
import { LinkIdentity, LinkTarget } from './linkCode.ts';
import { RemoteSession } from './session.ts';

const Saved = z.array(LinkTarget.extend({ id: z.string() }));
const MAX_LINKS = 20;

/** Runs sessions on linked computers, for example iPhone simulators on a Mac. */
export class RemoteProvider implements SessionProvider {
  readonly id = 'remote';
  readonly #file: string;
  readonly #identity: LinkIdentity;
  #hubs: LinkedHub[] = [];

  constructor(home: string) {
    this.#file = path.join(home, 'links.json');
    this.#identity = new LinkIdentity(home);
    if (!existsSync(this.#file)) return;
    try {
      this.#hubs = Saved.parse(JSON.parse(readFileSync(this.#file, 'utf8'))).map(({ id, ...target }) => new LinkedHub(id, target));
    } catch {
      // Links are quick to make again, so a damaged file must not stop the program.
      console.error(`${this.#file} could not be read. Link your other computers again.`);
    }
  }

  get linkKey(): string { return this.#identity.key; }

  links(): Link[] { return this.#hubs.map(({ id, name, state }) => ({ id, name, state })); }

  async link(code: string): Promise<Link> {
    const target = this.#identity.read(code);
    if (!target) throw new UserError(400, 'wrongCode', 'This link code is incomplete, or it was made for another BrowserHarbor.');
    if (this.#hubs.length >= MAX_LINKS) throw new UserError(409, 'tooManyLinks', 'Remove a linked computer first.');
    const hub = new LinkedHub(randomUUID(), target);
    await hub.refresh();
    if (hub.state !== 'online') throw new UserError(502, 'linkLost', `${hub.name} cannot be reached. It may have stopped. Start it again and use its new code.`);
    // The same computer again, with a new address.
    this.#hubs = [...this.#hubs.filter((item) => item.name !== hub.name), hub];
    this.#save();
    return { id: hub.id, name: hub.name, state: hub.state };
  }

  unlink(id: string): void {
    this.#hubs = this.#hubs.filter((hub) => hub.id !== id);
    this.#save();
  }

  async targets(): Promise<Target[]> {
    return this.#hubs.flatMap((hub) => hub.targets().map((target) => ({ ...target, id: `${hub.id}/${target.id}`, on: hub.name })));
  }

  async start(options: StartOptions, output: SessionOutput): Promise<ProviderSession> {
    const [hubId, ...rest] = options.targetId.split('/');
    const hub = this.#hubs.find((item) => item.id === hubId);
    if (!hub) throw new UserError(404, 'unknownTarget', 'This computer is no longer linked.');
    return RemoteSession.start(hub, { ...options, targetId: rest.join('/') }, output);
  }

  #save(): void {
    // The tokens in this file give access to the linked computers, so only this user may read it.
    writeFileSync(this.#file, JSON.stringify(this.#hubs.map(({ id, name, url, token }) => ({ id, name, url, token })), null, 2), { mode: 0o600 });
  }
}
