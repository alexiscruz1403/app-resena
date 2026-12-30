import swagger from '@fastify/swagger';
import Fastify, { type FastifyRequest } from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { createDb } from './db/client.js';
import { type Env, userAgent } from './env.js';
import { Queue } from './jobs/queue.js';
import { Cache } from './lib/cache.js';
import { Limiter } from './lib/limiter.js';
import { Mailer } from './lib/mailer.js';
import { Services } from './lib/services.js';
import { DuplicateFinder } from './modules/admin/duplicates.js';
import { Invitations } from './modules/admin/invitations.js';
import { PlatformState } from './modules/admin/platform.js';
import { AdminResources } from './modules/admin/resources.js';
import { adminRoutes } from './modules/admin/routes.js';
import { Summary } from './modules/admin/summary.js';
import { Accounts } from './modules/auth/accounts.js';
import { createAuth } from './modules/auth/auth.js';
import { AccountDeletion } from './modules/auth/deletion.js';
import { authRoutes } from './modules/auth/routes.js';
import { OfflineCatalog } from './modules/catalog/offline-catalog.js';
import { OwnCatalog } from './modules/catalog/own-catalog.js';
import { Spotify } from './modules/catalog/providers/spotify.js';
import { catalogRoutes } from './modules/catalog/routes.js';
import { Catalog } from './modules/catalog/service.js';
import { healthRoutes } from './modules/health/routes.js';
import { Photos } from './modules/profiles/photos.js';
import { profileRoutes, publicProfileRoutes } from './modules/profiles/routes.js';
import { Profiles } from './modules/profiles/service.js';
import { recommendationRoutes } from './modules/recommendations/routes.js';
import { Recommendations } from './modules/recommendations/service.js';
import { adminReportRoutes, reportRoutes } from './modules/reports/routes.js';
import { Reports } from './modules/reports/service.js';
import { ReviewReader } from './modules/reviews/reader.js';
import { reviewRoutes } from './modules/reviews/routes.js';
import { Reviews } from './modules/reviews/service.js';
import { searchesRoutes } from './modules/searches/routes.js';
import { shareRoutes } from './modules/share/routes.js';
import { socialRoutes } from './modules/social/routes.js';
import { Covers } from './modules/sync/covers.js';
import { syncRoutes } from './modules/sync/routes.js';
import { Synchronizer } from './modules/sync/service.js';
import { Social } from './modules/social/service.js';
import { authPlugin } from './plugins/auth.js';
import { errorsPlugin } from './plugins/errors.js';
import { redisPlugin } from './plugins/redis.js';

export async function buildApp(env: Env) {
  const app = Fastify({
    logger: {
      level: env.LOG_LEVEL,
      serializers: {
        req: (request: FastifyRequest) => ({
          method: request.method,
          // Whoever has the token of an invitation can use it.
          url: request.url.replace(/^(\/api\/invitations\/)[^?]+/, '$1[hidden]'),
          host: request.host,
          // Without the address: the privacy policy says it is not kept.
        }),
      },
    },
    // Caddy is in the same private network. The limits count by the address it passes on.
    trustProxy: 'loopback, linklocal, uniquelocal',
  }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const { pool, db } = createDb(env.DATABASE_URL, 10);
  // Without a listener, a connection lost while idle would end the process.
  pool.on('error', (error) => app.log.warn({ err: error }, 'idle database connection lost'));
  app.addHook('onClose', () => pool.end());

  await app.register(errorsPlugin);
  await app.register(redisPlugin, { url: env.REDIS_URL });
  await app.register(swagger, {
    openapi: { info: { title: 'Vinlist', version: env.APP_VERSION } },
    transform: jsonSchemaTransform,
  });
  const limiter = new Limiter(app.redis, app.log);
  const all = { name: 'all', max: env.MAX_REQUESTS_PER_MINUTE, seconds: 60 };
  // Before anything else, so too many requests do not even reach the database.
  app.addHook('onRequest', async (request) => {
    // Docker and the monitor ask for this one.
    if (request.routeOptions.url !== '/api/health') await limiter.use(all, request.ip);
  });
  const services = new Services(app.redis);
  const mailer = new Mailer({
    apiKey: env.RESEND_API_KEY,
    url: env.RESEND_URL,
    from: env.MAIL_FROM,
    log: app.log,
    report: services.reporter('resend'),
  });
  app.addHook('onClose', () => mailer.close());
  const auth = createAuth({ db, env, mailer, log: app.log });
  const accounts = new Accounts(db, env.MAX_GUESTS);
  const publicUrl = env.PUBLIC_URL;
  await app.register(authPlugin, { auth, origin: new URL(publicUrl).origin });

  await app.register(healthRoutes, {
    prefix: '/api',
    db,
    version: env.APP_VERSION,
    catalog: env.CATALOG_ENABLED,
  });
  const own = new OwnCatalog(db);
  const queue = new Queue(pool, app.log);
  // Runs before the hook that ends the pool: they go from the last one to the first.
  app.addHook('onClose', () => queue.close());
  const cache = new Cache(app.redis, app.log);
  let catalog: Catalog | undefined;
  if (env.CATALOG_ENABLED) {
    catalog = new Catalog({
      provider: new Spotify({
        apiUrl: env.SPOTIFY_API_URL,
        accountsUrl: env.SPOTIFY_ACCOUNTS_URL,
        clientId: env.SPOTIFY_CLIENT_ID,
        clientSecret: env.SPOTIFY_CLIENT_SECRET,
        log: app.log,
        report: services.reporter('spotify'),
      }),
      own,
      cache,
      queue,
      log: app.log,
    });
  }

  const reviews = catalog && new Reviews(db, catalog, queue);
  const reader = catalog && reviews && new ReviewReader(db, catalog, reviews);
  const social = new Social(db);
  const profiles = new Profiles(db, social, reader);
  const photos = new Photos(env.FILES_DIR);
  const reports = new Reports(db, reader);
  const deletion = new AccountDeletion({
    db,
    accounts,
    photos,
    filesDir: env.FILES_DIR,
    log: app.log,
  });

  await app.register(publicProfileRoutes, { prefix: '/api', profiles, photos, limiter });
  if (env.INDEX_HTML) {
    await app.register(shareRoutes, { profiles, index: env.INDEX_HTML, publicUrl });
  }
  await app.register(authRoutes, { prefix: '/api', auth, accounts, limiter, mailer, publicUrl });
  await app.register(
    async (members) => {
      members.addHook('onRequest', app.requireUser);
      await members.register(profileRoutes, {
        db,
        profiles,
        photos,
        limiter,
        auth,
        deletion,
        publicUrl,
      });
      await members.register(socialRoutes, { social, limiter });
      await members.register(reportRoutes, { reports, limiter });
      await members.register(searchesRoutes, { db });
      if (catalog && reviews && reader) {
        await members.register(catalogRoutes, { catalog, limiter });
        await members.register(reviewRoutes, { reviews, reader, limiter });
        await members.register(recommendationRoutes, {
          recommendations: new Recommendations({ db, catalog, reviews, queue }),
        });
        const offlineCatalog = new OfflineCatalog(own);
        const offlineReader = new ReviewReader(db, offlineCatalog, reviews);
        await members.register(syncRoutes, {
          synchronizer: new Synchronizer({
            db,
            own,
            reviews,
            reader: offlineReader,
            profiles: new Profiles(db, social, offlineReader),
            recommendations: new Recommendations({ db, catalog: offlineCatalog, reviews, queue }),
            log: app.log,
          }),
          covers: new Covers(
            env.COVERART_URL,
            userAgent(env),
            app.log,
            services.reporter('coverart'),
          ),
          limiter,
        });
      }
      await members.register(
        async (admins) => {
          admins.addHook('onRequest', app.requireAdmin);
          await admins.register(adminRoutes, {
            db,
            accounts,
            invitations: new Invitations(db, accounts, publicUrl),
            resources: new AdminResources(db),
            duplicates: new DuplicateFinder(db),
            platform: new PlatformState(db, app.redis, services),
            summary: new Summary(db, cache),
          });
          await admins.register(adminReportRoutes, { reports });
        },
        { prefix: '/admin' },
      );
    },
    { prefix: '/api' },
  );
  app.get('/api/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  return app;
}
