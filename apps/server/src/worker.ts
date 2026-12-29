import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PgBoss } from 'pg-boss';
import { pino } from 'pino';
import { createDb } from './db/client.js';
import { loadEnv, userAgent } from './env.js';
import { Enricher } from './jobs/enrich.js';
import { ListenBrainz } from './jobs/listenbrainz.js';
import { MusicBrainz } from './jobs/musicbrainz.js';
import {
  createQueues,
  ENRICH_QUEUE,
  type EnrichJob,
  RECOMMEND_QUEUE,
  type RecommendJob,
} from './jobs/queue.js';
import { Recommender } from './jobs/recommend.js';
import { Cache } from './lib/cache.js';
import { deleteExpired } from './modules/auth/cleanup.js';
import { OwnCatalog } from './modules/catalog/own-catalog.js';
import { Spotify } from './modules/catalog/providers/spotify.js';
import { Catalog } from './modules/catalog/service.js';
import { Reviews } from './modules/reviews/service.js';
import { createRedis } from './plugins/redis.js';
import { onShutdown } from './shutdown.js';

/** The worker has no HTTP server: Docker checks the age of this file instead. */
const HEARTBEAT_FILE = join(tmpdir(), 'worker-heartbeat');
const HEARTBEAT_MS = 10_000;
const CLEANUP_MS = 3_600_000;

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
  await createQueues(boss);
  const cache = new Cache(redis, log);
  // Shared, so the two kinds of jobs together do not go over its limit.
  const mb = new MusicBrainz({
    url: env.MUSICBRAINZ_URL,
    userAgent: userAgent(env),
    log,
  });
  const enricher = new Enricher({ db, mb, cache, log });
  // One at a time: MusicBrainz accepts one request per second.
  await boss.work<EnrichJob>(ENRICH_QUEUE, { batchSize: 1 }, async ([job]) => {
    if (job) await enricher.enrich(job.data);
  });

  const catalog = new Catalog({
    provider: new Spotify({
      apiUrl: env.SPOTIFY_API_URL,
      accountsUrl: env.SPOTIFY_ACCOUNTS_URL,
      clientId: env.SPOTIFY_CLIENT_ID,
      clientSecret: env.SPOTIFY_CLIENT_SECRET,
      log,
    }),
    own: new OwnCatalog(db),
    cache,
    // Nobody opened what is recommended, so there is nothing to bring from MusicBrainz.
    queue: { enrich: () => Promise.resolve() },
    log,
  });
  const recommender = new Recommender({
    db,
    mb,
    listenBrainz: new ListenBrainz({
      url: env.LISTENBRAINZ_URL,
      labsUrl: env.LISTENBRAINZ_LABS_URL,
      userAgent: userAgent(env),
      cache,
      log,
    }),
    catalog,
    reviews: new Reviews(db, catalog),
    cache,
    log,
  });
  await boss.work<RecommendJob>(RECOMMEND_QUEUE, { batchSize: 1 }, async ([job]) => {
    if (job) await recommender.recommend(job.data.userId);
  });
}

async function clean(): Promise<void> {
  try {
    await deleteExpired(db);
  } catch (error) {
    log.warn({ err: error }, 'cleanup failed');
  }
}

await beat();
await clean();
const heartbeat = setInterval(() => void beat(), HEARTBEAT_MS);
const cleanup = setInterval(() => void clean(), CLEANUP_MS);
log.info({ version: env.APP_VERSION }, 'worker ready');

onShutdown(log, async () => {
  clearInterval(heartbeat);
  clearInterval(cleanup);
  await boss.stop({ timeout: 8_000 });
  redis.disconnect();
  await pool.end();
});
