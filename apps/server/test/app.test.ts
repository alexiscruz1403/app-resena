import { saludSchema } from '@vynlist/shared';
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
    expect(saludSchema.parse(response.json())).toEqual({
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
    app.post(
      '/prueba',
      { schema: { body: z.object({ puntaje: z.number() }) } },
      async () => 'never',
    );
    const response = await app.inject({
      method: 'POST',
      url: '/prueba',
      payload: { puntaje: 'x' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: 'invalid_data',
      details: [{ field: 'puntaje' }],
    });
  });

  it('never shows an internal error', async () => {
    await start();
    app.get('/falla', async () => {
      throw new Error('password=123');
    });
    const response = await app.inject('/falla');
    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('password');
  });
});

it('publishes the OpenAPI document', async () => {
  await start();
  const document = (await app.inject('/api/openapi.json')).json();
  expect(Object.keys(document.paths)).toEqual(['/api/health']);
});
