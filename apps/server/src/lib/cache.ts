import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';

export interface Cached<T> {
  value: T;
  /** It came from Redis. */
  hit: boolean;
}

/** Reads from Redis, or calculates and saves. Without Redis it always calculates. */
export class Cache {
  readonly #redis: Redis;
  readonly #log: Pick<FastifyBaseLogger, 'debug'>;
  readonly #inFlight = new Map<string, Promise<unknown>>();

  constructor(redis: Redis, log: Pick<FastifyBaseLogger, 'debug'>) {
    this.#redis = redis;
    this.#log = log;
  }

  async read<T>(key: string): Promise<T | undefined> {
    try {
      const text = await this.#redis.get(key);
      return text === null ? undefined : (JSON.parse(text) as T);
    } catch (error) {
      this.#log.debug({ err: error, key }, 'cache read failed');
      return undefined;
    }
  }

  async save(key: string, value: unknown, seconds: number): Promise<void> {
    try {
      await this.#redis.set(key, JSON.stringify(value), 'EX', seconds);
    } catch (error) {
      this.#log.debug({ err: error, key }, 'cache write failed');
    }
  }

  /** Equal requests at the same time share one calculation. */
  async getOrCompute<T>(
    key: string,
    seconds: (value: T) => number,
    compute: () => Promise<T>,
  ): Promise<Cached<T>> {
    const cached = await this.read<T>(key);
    if (cached !== undefined) return { value: cached, hit: true };
    let pending = this.#inFlight.get(key) as Promise<T> | undefined;
    if (!pending) {
      pending = compute()
        .then(async (value) => {
          await this.save(key, value, seconds(value));
          return value;
        })
        .finally(() => this.#inFlight.delete(key));
      this.#inFlight.set(key, pending);
    }
    return { value: await pending, hit: false };
  }
}
