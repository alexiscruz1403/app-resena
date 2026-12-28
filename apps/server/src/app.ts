import swagger from '@fastify/swagger';
import Fastify from 'fastify';
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { createDb } from './db/client.js';
import type { Env } from './env.js';
import { Cola } from './jobs/queue.js';
import { Cache } from './lib/cache.js';
import { CatalogoPropio } from './modules/catalog/propios.js';
import { Spotify } from './modules/catalog/providers/spotify.js';
import { catalogRoutes } from './modules/catalog/routes.js';
import { Catalogo } from './modules/catalog/service.js';
import { healthRoutes } from './modules/health/routes.js';
import { errorsPlugin } from './plugins/errors.js';
import { redisPlugin } from './plugins/redis.js';

export async function buildApp(env: Env) {
  const app = Fastify({ logger: { level: env.LOG_LEVEL } }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const { pool, db } = createDb(env.DATABASE_URL, 10);
  // Without a listener, a connection lost while idle would end the process.
  pool.on('error', (error) => app.log.warn({ err: error }, 'idle database connection lost'));
  app.addHook('onClose', () => pool.end());

  await app.register(errorsPlugin);
  await app.register(redisPlugin, { url: env.REDIS_URL });
  await app.register(swagger, {
    openapi: { info: { title: 'Vynlist', version: env.APP_VERSION } },
    transform: jsonSchemaTransform,
  });
  await app.register(healthRoutes, {
    prefix: '/api',
    pool,
    version: env.APP_VERSION,
    catalogo: env.CATALOG_ENABLED,
  });
  if (env.CATALOG_ENABLED) {
    const cola = new Cola(pool, app.log);
    // Runs before the hook that ends the pool: they go from the last one to the first.
    app.addHook('onClose', () => cola.cerrar());
    const catalogo = new Catalogo({
      proveedor: new Spotify({
        apiUrl: env.SPOTIFY_API_URL,
        accountsUrl: env.SPOTIFY_ACCOUNTS_URL,
        clientId: env.SPOTIFY_CLIENT_ID,
        clientSecret: env.SPOTIFY_CLIENT_SECRET,
        log: app.log,
      }),
      propio: new CatalogoPropio(db),
      cache: new Cache(app.redis, app.log),
      cola,
      log: app.log,
    });
    await app.register(catalogRoutes, { prefix: '/api', catalogo });
  }
  app.get('/api/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  return app;
}
