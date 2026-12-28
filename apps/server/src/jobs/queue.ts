import { PgBoss } from 'pg-boss';
import type pg from 'pg';
import type { BaseLogger } from 'pino';

export const COLA_COMPLETAR = 'catalog-enrich';

/** pg-boss stores this in PostgreSQL, so it only has identifiers: never a text from Spotify. */
export type TrabajoCompletar =
  | {
      tipo: 'disco';
      id: string;
      upc: string | null;
      artistas: string[];
      pistas: { id: string; disco: number; numero: number; isrc: string | null }[];
    }
  | { tipo: 'artista'; id: string };

export async function crearCola(boss: PgBoss): Promise<void> {
  await boss.createQueue(COLA_COMPLETAR, {
    // The same resource waits only once.
    policy: 'short',
    retryLimit: 5,
    retryDelay: 60,
    retryBackoff: true,
    expireInSeconds: 600,
    deleteAfterSeconds: 86_400,
  });
}

/** Sends jobs from the API, over its own pool: the role has few connections. */
export class Cola {
  readonly #pool: pg.Pool;
  readonly #log: Pick<BaseLogger, 'warn'>;
  #boss: Promise<PgBoss> | undefined;

  constructor(pool: pg.Pool, log: Pick<BaseLogger, 'warn'>) {
    this.#pool = pool;
    this.#log = log;
  }

  /** Never fails: without the job only the genre and the original year are missing. */
  async completar(trabajo: TrabajoCompletar): Promise<void> {
    try {
      const boss = await this.#iniciar();
      await boss.send(COLA_COMPLETAR, trabajo, { singletonKey: `${trabajo.tipo}:${trabajo.id}` });
    } catch (error) {
      this.#log.warn({ err: error }, 'job not queued');
    }
  }

  async cerrar(): Promise<void> {
    const boss = await this.#boss?.catch(() => undefined);
    await boss?.stop({ graceful: false });
  }

  /** Starts with the first job: the API has to come up even when the database is down. */
  #iniciar(): Promise<PgBoss> {
    this.#boss ??= (async () => {
      const boss = new PgBoss({
        db: { executeSql: (texto, valores) => this.#pool.query(texto, valores) },
        supervise: false,
        schedule: false,
      });
      boss.on('error', (error) => this.#log.warn({ err: error }, 'job queue error'));
      await boss.start();
      await crearCola(boss);
      return boss;
    })().catch((error: unknown) => {
      this.#boss = undefined;
      throw error;
    });
    return this.#boss;
  }
}
