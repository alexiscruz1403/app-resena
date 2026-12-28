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
import { healthRoutes } from './modules/health/routes.js';
import { errorsPlugin } from './plugins/errors.js';
import { redisPlugin } from './plugins/redis.js';

export async function buildApp(env: Env) {
  const app = Fastify({ logger: { level: env.LOG_LEVEL } }).withTypeProvider<ZodTypeProvider>();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  const { pool } = createDb(env.DATABASE_URL, 10);
  // Without a listener, a connection lost while idle would end the process.
  pool.on('error', (error) => app.log.warn({ err: error }, 'idle database connection lost'));
  app.addHook('onClose', () => pool.end());

  await app.register(errorsPlugin);
  await app.register(redisPlugin, { url: env.REDIS_URL });
  await app.register(swagger, {
    openapi: { info: { title: 'Vynlist', version: env.APP_VERSION } },
    transform: jsonSchemaTransform,
  });
  await app.register(healthRoutes, { prefix: '/api', pool, version: env.APP_VERSION });
  app.get('/api/openapi.json', { schema: { hide: true } }, async () => app.swagger());

  return app;
}
