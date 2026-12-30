import type { BaseLogger } from 'pino';
import type { Report } from '../lib/services.js';
import { setTimeout as sleep } from 'node:timers/promises';

const TIMEOUT_MS = 10_000;

interface Options {
  url: string;
  /** Name, version and a contact: without them MusicBrainz blocks the requests. */
  userAgent: string;
  log: Pick<BaseLogger, 'debug'>;
  /** One request per second and IP, with some margin. */
  intervalMs?: number;
  waitsMs?: number[];
  report?: Report;
}

/** Only the worker uses it, one request at a time. */
export class MusicBrainz {
  readonly #options: Options;
  #next = 0;
  #turn: Promise<unknown> = Promise.resolve();

  constructor(options: Options) {
    this.#options = options;
  }

  /** Null for a 404. Throws when it keeps failing, so the job is tried again later. */
  get<T>(path: string, params: Record<string, string | number> = {}): Promise<T | null> {
    const request = this.#turn.then(() => this.#withRetries<T>(path, params));
    this.#turn = request.catch(() => undefined);
    return request;
  }

  async #withRetries<T>(path: string, params: Record<string, string | number>) {
    const { url: base, userAgent, log, intervalMs = 1_100 } = this.#options;
    // It answers 503 often, even below the limit.
    const waits = this.#options.waitsMs ?? [2_000, 5_000, 12_000, 30_000];
    const url = new URL(base + path);
    url.searchParams.set('fmt', 'json');
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, String(value));
    }
    for (let attempt = 0; ; attempt++) {
      await sleep(Math.max(0, this.#next - Date.now()));
      this.#next = Date.now() + intervalMs;
      let reason: string;
      try {
        const response = await fetch(url, {
          headers: { 'user-agent': userAgent, accept: 'application/json' },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        this.#options.report?.(response.status);
        if (response.ok) return (await response.json()) as T;
        await response.body?.cancel();
        // 400: an identifier it does not accept. Asking again would not change it.
        if (response.status === 404 || response.status === 400) return null;
        reason = `status ${response.status}`;
      } catch (error) {
        reason = error instanceof Error ? error.name : 'unknown';
        this.#options.report?.(null);
      }
      const wait = waits[attempt];
      if (wait === undefined) throw new Error(`MusicBrainz is not answering: ${reason}`);
      log.debug({ reason, wait }, 'musicbrainz failed, waiting');
      await sleep(wait);
    }
  }
}
