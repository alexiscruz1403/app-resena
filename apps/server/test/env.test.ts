import { describe, expect, it } from 'vitest';
import { loadEnv } from '../src/env.js';

const valid = {
  DATABASE_URL: 'postgresql://u:p@db:5432/x',
  REDIS_URL: 'redis://cache:6379',
  BETTER_AUTH_SECRET: 'x'.repeat(32),
};

describe('loadEnv', () => {
  it('fills in the defaults', () => {
    expect(loadEnv(valid)).toMatchObject({ PORT: 4000, LOG_LEVEL: 'info', APP_VERSION: 'dev' });
  });

  it('names the wrong variables without showing their values', () => {
    const load = () =>
      loadEnv({ ...valid, DATABASE_URL: 'secret-value', PORT: 'abc', BETTER_AUTH_SECRET: 'short' });
    expect(load).toThrow(
      'Missing or invalid environment variables: DATABASE_URL, PORT, BETTER_AUTH_SECRET',
    );
    expect(load).not.toThrow(/secret-value|short/);
  });
});
