import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PgBoss } from 'pg-boss';
import { pino } from 'pino';
import { createDb } from './db/client.js';
import { loadEnv, userAgent } from './env.js';
import { alertProblems } from './jobs/alerts.js';
import { checkCovers } from './jobs/cover-check.js';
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
import { Mailer } from './lib/mailer.js';
import { Services } from './lib/services.js';
import { workerSeen } from './modules/admin/signals.js';
import { deleteExpired } from './modules/auth/cleanup.js';
import { OwnCatalog } from './modules/catalog/own-catalog.js';
import { Spotify } from './modules/catalog/providers/spotify.js';
import { Catalog } from './modules/catalog/service.js';
import { Covers } from './modules/sync/covers.js';
import { Reviews } from './modules/reviews/service.js';
import { createRedis } from './plugins/redis.js';
import { onShutdown } from './shutdown.js';

/** The worker has no HTTP server: Docker checks the age of this file instead. */
const HEARTBEAT_FILE = join(tmpdir(), 'worker-heartbeat');
const HEARTBEAT_MS = 10_000;
/** For the panel, which cannot see that file. */
const SEEN_MS = 60_000;
const HOURLY_MS = 3_600_000;
const COVERS_MS = 600_000;

const env = loadEnv();
const log = pino({ level: env.LOG_LEVEL });
const { pool, db } = createDb(env.DATABASE_URL, 1);
pool.on('error', (error) => log.warn({ err: error }, 'idle database connection lost'));
const redis = createRedis(env.REDIS_URL, log);
const boss = new PgBoss({ connectionString: env.DATABASE_URL, max: 4 });
boss.on('error', (error) => log.error(error, 'job queue error'));

const services = new Services(redis);
const mailer = new Mailer({
  apiKey: env.RESEND_API_KEY,
  url: env.RESEND_URL,
  from: env.MAIL_FROM,
  log,
  report: services.reporter('resend'),
});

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
    report: services.reporter('musicbrainz'),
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
      report: services.reporter('spotify'),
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
      report: services.reporter('listenbrainz'),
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

/** A failure of one of these waits for the next time: it never stops the worker. */
const attempt = (name: string, work: () => Promise<void>) => async () => {
  try {
    await work();
  } catch (error) {
    log.warn({ err: error }, `${name} failed`);
  }
};
const seen = attempt('signal', () => workerSeen(db));
const hourly = async () => {
  await attempt('cleanup', () => deleteExpired(db))();
  await attempt('alerts', () =>
    alertProblems({ db, services, mailer, publicUrl: env.PUBLIC_URL }),
  )();
};

const closing = new AbortController();
const covers = new Covers(env.COVERART_URL, userAgent(env), log, services.reporter('coverart'));
let checking = Promise.resolve();
let busy = false;
/** Asks for one each second, so it can take longer than the interval. */
function lookForCovers(): void {
  if (busy) return;
  busy = true;
  checking = attempt('covers', () => checkCovers(db, covers, closing.signal))().finally(() => {
    busy = false;
  });
}

await beat();
await seen();
await hourly();
const timers = [
  setInterval(() => void beat(), HEARTBEAT_MS),
  setInterval(() => void seen(), SEEN_MS),
  setInterval(() => void hourly(), HOURLY_MS),
];
if (env.CATALOG_ENABLED) {
  lookForCovers();
  timers.push(setInterval(lookForCovers, COVERS_MS));
}
log.info({ version: env.APP_VERSION }, 'worker ready');

onShutdown(log, async () => {
  for (const timer of timers) clearInterval(timer);
  closing.abort();
  mailer.close();
  await boss.stop({ timeout: 8_000 });
  await checking;
  redis.disconnect();
  await pool.end();
});
