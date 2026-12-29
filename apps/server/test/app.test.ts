import { healthSchema } from '@vynlist/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.js';
import { downDatabaseUrl, downRedisUrl, testEnv } from './helpers.js';

let app: Awaited<ReturnType<typeof buildApp>>;
const start = async (overrides?: Record<string, string>) => {
  app = await buildApp(testEnv(overrides));
  return app;
};
afterEach(() => app.close());

describe('GET /api/health', () => {
  it('says ok and which version is running', async () => {
    await start();
    await vi.waitFor(() => expect(app.redis.status).toBe('ready'), 5_000);
    const response = await app.inject('/api/health');
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(healthSchema.parse(response.json())).toEqual({
      status: 'ok',
      version: 'test-version',
      catalog: false,
      services: { database: 'ok', cache: 'ok' },
    });
  });

  it('keeps working without Redis', async () => {
    await start({ REDIS_URL: downRedisUrl });
    const response = await app.inject('/api/health');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'degraded',
      services: { database: 'ok', cache: 'down' },
    });
  });

  it('answers 503 without the database', async () => {
    await start({ DATABASE_URL: downDatabaseUrl });
    const response = await app.inject('/api/health');
    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ status: 'down', services: { database: 'down' } });
  });
});

describe('errors', () => {
  it('uses the common shape for an unknown route', async () => {
    await start();
    const response = await app.inject('/api/nada');
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: 'not_found' });
  });

  it('says which field is wrong', async () => {
    await start();
    app.post('/test', { schema: { body: z.object({ score: z.number() }) } }, async () => 'never');
    const response = await app.inject({
      method: 'POST',
      url: '/test',
      payload: { score: 'x' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: 'invalid_data',
      details: [{ field: 'score' }],
    });
  });

  it('never shows an internal error', async () => {
    await start();
    app.get('/failure', async () => {
      throw new Error('password=123');
    });
    const response = await app.inject('/failure');
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('password');
  });
});

/** Whoever has no session only reaches these. */
const PUBLIC = [
  'GET /api/health',
  'GET /api/invitations/{token}',
  'GET /api/registration',
  'GET /api/public/profiles/{username}',
  'GET /api/public/profiles/{username}/photo',
  'GET /api/auth/pending',
  'GET /api/auth/session',
  'POST /api/auth/confirm-email',
  'POST /api/auth/correct-email',
  'POST /api/auth/forgot-password',
  'POST /api/auth/register',
  'POST /api/auth/resend-code',
  'POST /api/auth/reset-password',
  'POST /api/auth/sign-in',
  'POST /api/auth/sign-out',
];

it('asks for a session in every route that is not on the list', async () => {
  await start({ CATALOG_ENABLED: 'true' });
  const { paths } = (await app.inject('/api/openapi.json')).json() as {
    paths: Record<string, Record<string, unknown>>;
  };
  const routes = Object.entries(paths).flatMap(([path, methods]) =>
    Object.keys(methods).map((method) => ({ method: method.toUpperCase(), path })),
  );
  const names = routes.map(({ method, path }) => `${method} ${path}`);
  expect(names).toEqual(expect.arrayContaining(PUBLIC));
  expect(names).toContain('GET /api/search');
  const closed = routes.filter(({ method, path }) => !PUBLIC.includes(`${method} ${path}`));
  expect(closed.length).toBeGreaterThan(20);
  for (const { method, path } of closed) {
    const url = path.replace('{username}', 'someone').replace(/\{\w+\}/, crypto.randomUUID());
    const response = await app.inject({ method: method as 'GET', url });
    expect([method, path, response.statusCode]).toEqual([method, path, 401]);
  }
});
