import type { FastifyBaseLogger } from 'fastify';
import type { Redis } from 'ioredis';

export interface Guardado<T> {
  valor: T;
  /** It came from Redis. */
  hit: boolean;
}

/** Reads from Redis, or calculates and saves. Without Redis it always calculates. */
export class Cache {
  readonly #redis: Redis;
  readonly #log: Pick<FastifyBaseLogger, 'debug'>;
  readonly #enCurso = new Map<string, Promise<unknown>>();

  constructor(redis: Redis, log: Pick<FastifyBaseLogger, 'debug'>) {
    this.#redis = redis;
    this.#log = log;
  }

  async leer<T>(clave: string): Promise<T | undefined> {
    try {
      const texto = await this.#redis.get(clave);
      return texto === null ? undefined : (JSON.parse(texto) as T);
    } catch (error) {
      this.#log.debug({ err: error, clave }, 'cache read failed');
      return undefined;
    }
  }

  async guardar(clave: string, valor: unknown, segundos: number): Promise<void> {
    try {
      await this.#redis.set(clave, JSON.stringify(valor), 'EX', segundos);
    } catch (error) {
      this.#log.debug({ err: error, clave }, 'cache write failed');
    }
  }

  /** Equal requests at the same time share one calculation. */
  async obtener<T>(
    clave: string,
    segundos: (valor: T) => number,
    calcular: () => Promise<T>,
  ): Promise<Guardado<T>> {
    const guardado = await this.leer<T>(clave);
    if (guardado !== undefined) return { valor: guardado, hit: true };
    let calculo = this.#enCurso.get(clave) as Promise<T> | undefined;
    if (!calculo) {
      calculo = calcular()
        .then(async (valor) => {
          await this.guardar(clave, valor, segundos(valor));
          return valor;
        })
        .finally(() => this.#enCurso.delete(clave));
      this.#enCurso.set(clave, calculo);
    }
    return { valor: await calculo, hit: false };
  }
}
