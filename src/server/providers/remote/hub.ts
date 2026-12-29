import type { Target, TargetsResponse } from '../../../shared/protocol.ts';
import { UserError } from '../provider.ts';
import type { LinkTarget } from './linkCode.ts';

const LIST_MS = 8000;
/** The dashboard asks every two seconds. A linked computer is asked less often. */
const REFRESH_MS = 5000;

/** Another BrowserHarbor that this one may use. */
export class LinkedHub {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly token: string;
  state: 'connecting' | 'online' | 'offline' = 'connecting';
  #targets: Target[] = [];
  #askedAt = 0;
  #asking?: Promise<void> | undefined;

  constructor(id: string, target: LinkTarget) {
    this.id = id;
    this.name = target.name;
    this.url = target.url.replace(/\/+$/, '');
    this.token = target.token;
  }

  /** The last known answer. A slow or missing computer never holds up the dashboard. */
  targets(): Target[] {
    if (Date.now() - this.#askedAt > REFRESH_MS) void this.refresh();
    return this.state === 'online' ? this.#targets : [];
  }

  refresh(): Promise<void> {
    this.#askedAt = Date.now();
    this.#asking ??= (async () => {
      try {
        this.#targets = ((await (await this.call('/api/targets', {}, LIST_MS)).json()) as TargetsResponse).targets;
        this.state = 'online';
      } catch {
        this.state = 'offline';
      }
      this.#asking = undefined;
    })();
    return this.#asking;
  }

  async call(route: string, options: RequestInit, timeoutMs: number): Promise<Response> {
    let response: Response;
    try {
      // Redirects are refused, because the token would go along with them.
      response = await fetch(this.url + route, { ...options, redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { ...options.headers, authorization: `Bearer ${this.token}` } });
    } catch (error) {
      throw new UserError(502, 'linkLost', (error as Error).name === 'TimeoutError' ? `${this.name} did not answer in time.` : `${this.name} cannot be reached.`);
    }
    if (response.ok) return response;
    const { error } = (await response.json().catch(() => ({}))) as { error?: { code?: string; message?: string } };
    throw new UserError(error ? response.status : 502, error?.code ?? 'linkLost', error?.message ?? `${this.name} answered with an error (${response.status}).`);
  }
}
