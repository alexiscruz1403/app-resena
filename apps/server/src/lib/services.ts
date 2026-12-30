import type { PlatformService } from '@vynlist/shared';
import type { Redis } from 'ioredis';

export type Provider = Extract<
  PlatformService,
  'spotify' | 'musicbrainz' | 'listenbrainz' | 'coverart' | 'resend'
>;
export const PROVIDERS: Provider[] = [
  'spotify',
  'musicbrainz',
  'listenbrainz',
  'coverart',
  'resend',
];

/** What a provider answered. Null when it did not. */
export type Report = (status: number | null) => void;
export interface LastAnswer {
  ok: boolean;
  status: number | null;
  at: string;
}

const REPEAT_MS = 60_000;
const KEPT_SECONDS = 7 * 86_400;
const keyOf = (provider: Provider) => `status:${provider}`;

/** Not finding something is also an answer. */
const works = (status: number | null) =>
  status !== null && (status < 400 || status === 400 || status === 404);

/**
 * How it went the last time each provider was used (ADM-8). Nothing is asked only to know this: their
 * limits are for the people. In Redis, because the API and the worker use the same ones.
 */
export class Services {
  readonly #redis: Redis;
  readonly #saved = new Map<Provider, { status: number | null; at: number }>();

  constructor(redis: Redis) {
    this.#redis = redis;
  }

  /** For a client to say what each request got. Never fails and never makes it wait. */
  reporter(provider: Provider): Report {
    return (status) => {
      const now = Date.now();
      const before = this.#saved.get(provider);
      if (before && before.status === status && now - before.at < REPEAT_MS) return;
      this.#saved.set(provider, { status, at: now });
      const answer: LastAnswer = { ok: works(status), status, at: new Date(now).toISOString() };
      this.#redis
        .set(keyOf(provider), JSON.stringify(answer), 'EX', KEPT_SECONDS)
        .catch(() => this.#saved.delete(provider));
    };
  }

  /** Null for the ones nobody used lately, and for all of them without Redis. */
  async last(provider: Provider): Promise<LastAnswer | null> {
    try {
      const text = await this.#redis.get(keyOf(provider));
      return text ? (JSON.parse(text) as LastAnswer) : null;
    } catch {
      return null;
    }
  }
}
