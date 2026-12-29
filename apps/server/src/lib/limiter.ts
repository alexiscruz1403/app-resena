import type { Redis } from 'ioredis';
import type { BaseLogger } from 'pino';
import { AppError } from './app-error.js';
import { hashToken } from './tokens.js';

export interface Limit {
  name: string;
  max: number;
  seconds: number;
}

/**
 * Counts attempts in Redis. If it is down they are counted in this process, so the limits never
 * disappear.
 */
export class Limiter {
  readonly #redis: Redis;
  readonly #log: Pick<BaseLogger, 'debug'>;
  readonly #local = new Map<string, { count: number; until: number }>();

  constructor(redis: Redis, log: Pick<BaseLogger, 'debug'>) {
    this.#redis = redis;
    this.#log = log;
  }

  /** Throws a 429 when there were too many. `who` can be an email, so only its hash is stored. */
  async use(limit: Limit, who: string): Promise<void> {
    const { count, wait } = await this.#count(keyOf(limit, who), limit.seconds);
    if (count > limit.max) throw tooMany(wait);
  }

  /** Seconds left until the limit starts again. 0 when nothing was counted. */
  async wait(limit: Limit, who: string): Promise<number> {
    const key = keyOf(limit, who);
    try {
      return Math.max(0, await this.#redis.ttl(key));
    } catch {
      const entry = this.#local.get(key);
      return entry ? Math.max(0, Math.ceil((entry.until - Date.now()) / 1000)) : 0;
    }
  }

  async #count(key: string, seconds: number): Promise<{ count: number; wait: number }> {
    try {
      const results = await this.#redis
        .multi()
        .incr(key)
        .expire(key, seconds, 'NX')
        .ttl(key)
        .exec();
      const error = results?.find(([failure]) => failure)?.[0];
      if (!results || error) throw error ?? new Error('transaction discarded');
      return { count: Number(results[0]![1]), wait: Math.max(1, Number(results[2]![1])) };
    } catch (error) {
      this.#log.debug({ err: error }, 'limit counted without redis');
      return this.#countHere(key, seconds);
    }
  }

  #countHere(key: string, seconds: number) {
    const now = Date.now();
    for (const [old, { until }] of this.#local) if (until <= now) this.#local.delete(old);
    const entry = this.#local.get(key) ?? { count: 0, until: now + seconds * 1000 };
    entry.count++;
    this.#local.set(key, entry);
    return { count: entry.count, wait: Math.ceil((entry.until - now) / 1000) };
  }
}

const keyOf = (limit: Limit, who: string) => `limit:${limit.name}:${hashToken(who).slice(0, 32)}`;

function tooMany(seconds: number): AppError {
  const wait =
    seconds < 90
      ? `${seconds} ${seconds === 1 ? 'segundo' : 'segundos'}`
      : seconds < 5400
        ? `${Math.ceil(seconds / 60)} minutos`
        : `${Math.ceil(seconds / 3600)} horas`;
  return new AppError(429, 'too_many_requests', `Esperá ${wait} y probá de nuevo.`, {
    retryAfter: seconds,
  });
}
