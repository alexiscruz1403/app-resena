import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PgBoss } from 'pg-boss';
import { pino } from 'pino';
import { createDb } from './db/client.js';
import { loadEnv } from './env.js';
import { Completador } from './jobs/enrich.js';
import { MusicBrainz } from './jobs/musicbrainz.js';
import { COLA_COMPLETAR, crearCola, type TrabajoCompletar } from './jobs/queue.js';
import { Cache } from './lib/cache.js';
import { createRedis } from './plugins/redis.js';
import { onShutdown } from './shutdown.js';

/** The worker has no HTTP server: Docker checks the age of this file instead. */
const HEARTBEAT_FILE = join(tmpdir(), 'worker-heartbeat');
const HEARTBEAT_MS = 10_000;

const env = loadEnv();
const log = pino({ level: env.LOG_LEVEL });
const { pool, db } = createDb(env.DATABASE_URL, 1);
pool.on('error', (error) => log.warn({ err: error }, 'idle database connection lost'));
const redis = createRedis(env.REDIS_URL, log);
const boss = new PgBoss({ connectionString: env.DATABASE_URL, max: 4 });
boss.on('error', (error) => log.error(error, 'job queue error'));

async function beat(): Promise<void> {
  try {
    await pool.query('SELECT 1');
    await writeFile(HEARTBEAT_FILE, '');
  } catch (error) {
    log.warn({ err: error }, 'heartbeat failed');
  }
}

await boss.start();
if (env.CATALOG_ENABLED) {
  await crearCola(boss);
  const completador = new Completador({
    db,
    mb: new MusicBrainz({
      url: env.MUSICBRAINZ_URL,
      userAgent: `Vynlist/${env.APP_VERSION} (${env.PUBLIC_URL})`,
      log,
    }),
    cache: new Cache(redis, log),
    log,
  });
  // One at a time: MusicBrainz accepts one request per second.
  await boss.work<TrabajoCompletar>(COLA_COMPLETAR, { batchSize: 1 }, async ([job]) => {
    if (job) await completador.completar(job.data);
  });
}
await beat();
const heartbeat = setInterval(() => void beat(), HEARTBEAT_MS);
log.info({ version: env.APP_VERSION }, 'worker ready');

onShutdown(log, async () => {
  clearInterval(heartbeat);
  await boss.stop({ timeout: 8_000 });
  redis.disconnect();
  await pool.end();
});
