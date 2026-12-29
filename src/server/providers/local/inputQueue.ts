interface Item { merge: string | null; run: () => Promise<void> }

/**
 * Runs input one step at a time so that clicks and keys stay in order.
 * Steps with the same merge key that are still waiting are replaced by the newest one,
 * which stops mouse movement from piling up behind a slow page.
 */
export class InputQueue {
  readonly #waiting: Item[] = [];
  readonly #onDrop: () => void;
  readonly #limit: number;
  readonly #stepTimeoutMs: number;
  #running = false;

  constructor(onDrop: () => void, limit = 500, stepTimeoutMs = 10_000) {
    this.#onDrop = onDrop;
    this.#limit = limit;
    this.#stepTimeoutMs = stepTimeoutMs;
  }

  push(run: () => Promise<void>, merge: string | null = null): void {
    const last = this.#waiting.at(-1);
    if (merge !== null && last?.merge === merge) last.run = run;
    else if (this.#waiting.length >= this.#limit) return this.#onDrop();
    else this.#waiting.push({ merge, run });
    if (!this.#running) void this.#drain();
  }

  clear(): void {
    this.#waiting.length = 0;
  }

  async #drain(): Promise<void> {
    this.#running = true;
    for (let item = this.#waiting.shift(); item; item = this.#waiting.shift()) {
      // A page that never answers must not block input for ever.
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<void>((resolve) => { timer = setTimeout(resolve, this.#stepTimeoutMs); });
      await Promise.race([item.run().catch(() => undefined), timeout]);
      clearTimeout(timer);
    }
    this.#running = false;
  }
}
