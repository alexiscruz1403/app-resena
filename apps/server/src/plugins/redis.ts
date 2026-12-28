import fp from 'fastify-plugin';
import { Redis } from 'ioredis';

declare module 'fastify' {
  interface FastifyInstance {
    redis: Redis;
  }
}

/** Redis is only a cache: commands fail right away when it is down, and the app keeps going. */
export const redisPlugin = fp<{ url: string }>(async (app, { url }) => {
  const redis = new Redis(url, {
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    connectTimeout: 2_000,
    commandTimeout: 1_000,
    retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
  });
  let down = false;
  // One line per outage, not one per retry.
  redis.on('error', (error) => {
    if (!down) app.log.warn({ err: error }, 'redis is down');
    down = true;
  });
  redis.on('ready', () => {
    if (down) app.log.info('redis is back');
    down = false;
  });
  app.decorate('redis', redis);
  app.addHook('onClose', () => redis.disconnect());
});
