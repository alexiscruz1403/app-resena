import { loadEnv } from '../src/env.js';

export const databaseUrl =
  process.env['DATABASE_URL_TEST'] ?? 'postgresql://vynlist:vynlist@localhost:5436/vynlist_test';
export const redisUrl = process.env['REDIS_URL_TEST'] ?? 'redis://localhost:6382/1';

/** Nothing listens on port 1. */
export const downDatabaseUrl = 'postgresql://nobody:nothing@127.0.0.1:1/none';
export const downRedisUrl = 'redis://127.0.0.1:1';

export const testEnv = (overrides: Record<string, string> = {}) =>
  loadEnv({
    DATABASE_URL: databaseUrl,
    REDIS_URL: redisUrl,
    LOG_LEVEL: process.env['TEST_LOG'] ?? 'silent',
    APP_VERSION: 'test-version',
    PUBLIC_URL: 'http://localhost:4203',
    BETTER_AUTH_SECRET: 'only-for-the-tests-0123456789abcdef',
    ...overrides,
  });
