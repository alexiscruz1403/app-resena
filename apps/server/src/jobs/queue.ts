import { PgBoss } from 'pg-boss';
import type pg from 'pg';
import type { BaseLogger } from 'pino';

export const ENRICH_QUEUE = 'catalog-enrich-2';

/** pg-boss stores this in PostgreSQL, so it only has identifiers: never a text from Spotify. */
export type EnrichJob =
  | {
      kind: 'release';
      id: string;
      upc: string | null;
      artists: string[];
      tracks: { id: string; disc: number; position: number; isrc: string | null }[];
    }
  | { kind: 'artist'; id: string };

export async function createEnrichQueue(boss: PgBoss): Promise<void> {
  await boss.createQueue(ENRICH_QUEUE, {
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
export class Queue {
  readonly #pool: pg.Pool;
  readonly #log: Pick<BaseLogger, 'warn'>;
  #boss: Promise<PgBoss> | undefined;

  constructor(pool: pg.Pool, log: Pick<BaseLogger, 'warn'>) {
    this.#pool = pool;
    this.#log = log;
  }

  /** Never fails: without the job only the genre and the original year are missing. */
  async enrich(job: EnrichJob): Promise<void> {
    try {
      const boss = await this.#start();
      await boss.send(ENRICH_QUEUE, job, { singletonKey: `${job.kind}:${job.id}` });
    } catch (error) {
      this.#log.warn({ err: error }, 'job not queued');
    }
  }

  async close(): Promise<void> {
    const boss = await this.#boss?.catch(() => undefined);
    await boss?.stop({ graceful: false });
  }

  /** Starts with the first job: the API has to come up even when the database is down. */
  #start(): Promise<PgBoss> {
    this.#boss ??= (async () => {
      const boss = new PgBoss({
        db: { executeSql: (text, values) => this.#pool.query(text, values) },
        supervise: false,
        schedule: false,
      });
      boss.on('error', (error) => this.#log.warn({ err: error }, 'job queue error'));
      await boss.start();
      await createEnrichQueue(boss);
      return boss;
    })().catch((error: unknown) => {
      this.#boss = undefined;
      throw error;
    });
    return this.#boss;
  }
}
