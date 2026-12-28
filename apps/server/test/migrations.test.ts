import { eq } from 'drizzle-orm';
import { afterAll, expect, it } from 'vitest';
import { createDb } from '../src/db/client.js';
import { runMigrations } from '../src/db/migrate.js';
import { appSetting } from '../src/db/schema.js';
import { databaseUrl } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
afterAll(() => pool.end());

const applied = async () =>
  (await pool.query('SELECT hash FROM drizzle.__drizzle_migrations')).rows.length;

it('does nothing the second time', async () => {
  const before = await applied();
  expect(before).toBeGreaterThan(0);
  await runMigrations(databaseUrl);
  expect(await applied()).toBe(before);
});

it('stores a setting as JSON', async () => {
  const key = 'test.setting';
  try {
    await db.insert(appSetting).values({ key, value: { open: false } });
    const [row] = await db.select().from(appSetting).where(eq(appSetting.key, key));
    expect(row?.value).toEqual({ open: false });
    expect(row?.updatedAt).toBeInstanceOf(Date);
  } finally {
    await db.delete(appSetting).where(eq(appSetting.key, key));
  }
});
