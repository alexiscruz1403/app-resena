import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { count, getTableName } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { createDb } from '../src/db/client.js';
import * as t from '../src/db/schema.js';
import { EMPTIED, KEPT } from '../src/modules/auth/clearing.js';
import { clearAccounts, Client, emailOf, seedUser } from './accounts-data.js';
import { clearCatalog } from './catalog-data.js';
import { databaseUrl, redisUrl, testEnv } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
const redis = new Redis(redisUrl);
let files: string;
const ids: Record<string, string> = {};
const PEOPLE = ['ana', 'lola', 'admin'];

/** Runs the command as it is run by hand. */
function run(...args: string[]): Promise<{ code: number; out: string }> {
  const server = fileURLToPath(new URL('..', import.meta.url));
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ['--import', 'tsx', 'src/cli/clear-data.ts', ...args],
      {
        cwd: server,
        env: {
          ...process.env,
          DATABASE_URL: databaseUrl,
          REDIS_URL: redisUrl,
          FILES_DIR: files,
          LOG_LEVEL: 'silent',
          BETTER_AUTH_SECRET: 'only-for-the-tests-0123456789abcdef',
        },
      },
      (error, stdout, stderr) =>
        resolve({ code: error ? Number(error.code) : 0, out: stdout + stderr }),
    );
  });
}

const rows = async (table: PgTable) => (await db.select({ n: count() }).from(table))[0]!.n;
const everyTable = async () => {
  const found: Record<string, number> = {};
  for (const table of [...EMPTIED, ...KEPT]) found[getTableName(table)] = await rows(table);
  return found;
};
const usernames = async () =>
  (await db.select({ username: t.appUser.username }).from(t.appUser)).map((u) => u.username).sort();

/** Each of the three has a review, and does everything with the other two. */
beforeEach(async () => {
  await redis.flushdb();
  await clearAccounts(pool);
  await clearCatalog(pool);
  files = await mkdtemp(join(tmpdir(), 'vinlist-'));
  await mkdir(join(files, 'photos'));
  const [release] = await db
    .insert(t.releaseGroup)
    .values({ title: 'Disco', kind: 'album', trackCount: 1 })
    .returning();
  await db.insert(t.genre).values({ name: 'rock' });
  const reviews: Record<string, string> = {};
  for (const name of PEOPLE) {
    const image = randomUUID();
    await writeFile(join(files, 'photos', `${image}.webp`), '');
    const role = name === 'admin' ? 'admin' : 'user';
    const userId = (ids[name] = await seedUser(db, name, { role, image }));
    const [review] = await db
      .insert(t.review)
      .values({ userId, releaseGroupId: release!.id, body: `De ${name}`, score: 8 })
      .returning();
    reviews[name] = review!.id;
    await db.insert(t.searchHistory).values({ userId, query: 'rock' });
    await db.insert(t.recommendation).values({ userId, items: [] });
    const result = { reviewId: review!.id, version: 1 };
    await db.insert(t.syncOp).values({ opId: randomUUID(), userId, result });
  }
  for (const from of PEOPLE) {
    for (const to of PEOPLE.filter((name) => name !== from)) {
      const [me, other] = [ids[from]!, ids[to]!];
      await db.insert(t.reviewLike).values({ reviewId: reviews[to]!, userId: me });
      await db.insert(t.reviewComment).values({ reviewId: reviews[to]!, userId: me, body: from });
      await db
        .insert(t.userFollow)
        .values({ followerId: me, followedId: other, status: 'accepted', acceptedAt: new Date() });
      await db.insert(t.userBlock).values({ blockerId: me, blockedId: other });
      await db.insert(t.contentReport).values({ reporterId: me, profileId: other, reason: 'spam' });
    }
  }
  await db.insert(t.adminAction).values({ adminId: ids['admin']!, action: 'registration_closed' });
  await db
    .insert(t.invitation)
    .values({ tokenHash: 'x', createdBy: ids['admin']!, expiresAt: new Date() });
  await db.update(t.appUser).set({ hiddenReason: 'spam', hiddenAt: new Date() });
});
afterEach(() => rm(files, { recursive: true, force: true }));
afterAll(async () => {
  await clearAccounts(pool);
  await clearCatalog(pool);
  redis.disconnect();
  await pool.end();
});

/** What is left of two people when the activity of the third one goes. */
const OF_TWO = {
  review: 2,
  review_like: 2,
  review_comment: 2,
  user_follow: 2,
  user_block: 2,
  search_history: 2,
  recommendation: 2,
  sync_op: 2,
};

async function adminSignsIn() {
  const app = await buildApp(testEnv({ FILES_DIR: files }));
  try {
    await vi.waitFor(() => expect(app.redis.status).toBe('ready'), 5_000);
    const admin = await new Client(() => app).signIn('admin');
    expect((await admin.get('/api/me')).statusCode).toBe(200);
  } finally {
    await app.close();
  }
}

it('knows every table', async () => {
  const { rows: found } = await pool.query<{ name: string }>(
    `SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public'`,
  );
  expect([...EMPTIED, ...KEPT].map(getTableName).sort()).toEqual(found.map((r) => r.name).sort());
});

it('changes nothing without --yes, or without someone to clear', async () => {
  const before = await everyTable();
  const all = await run('--all');
  expect([all.code, all.out]).toEqual([0, expect.stringContaining('Nothing was deleted')]);
  expect(all.out).toContain('app_user: 2');
  const one = await run(emailOf('ana'));
  expect([one.code, one.out]).toEqual([0, expect.stringContaining('review_like: 2')]);
  expect((await run('nobody@example.com', '--yes')).code).toBe(1);
  for (const wrong of [[], ['--yes'], ['ana'], ['--all', emailOf('ana'), '--yes']]) {
    expect((await run(...wrong)).code).toBe(2);
  }
  expect(await everyTable()).toEqual(before);
  expect(await readdir(join(files, 'photos'))).toHaveLength(3);
});

it('deletes a guest with their account, and nothing of the others', async () => {
  expect((await run('ANA@Example.com', '--yes')).code).toBe(0);
  expect(await usernames()).toEqual(['admin', 'lola']);
  expect(await everyTable()).toMatchObject({ ...OF_TWO, release_group: 1, invitation: 1 });
  expect(await readdir(join(files, 'photos'))).toHaveLength(2);
  expect(await readFile(join(files, 'deleted-accounts.txt'), 'utf8')).toContain(ids['ana']);
});

it('keeps the account of the administrator, without what they did', async () => {
  expect((await run(emailOf('admin'), '--yes')).code).toBe(0);
  expect(await usernames()).toEqual(['admin', 'ana', 'lola']);
  expect(await everyTable()).toMatchObject({
    ...OF_TWO,
    content_report: 2,
    admin_action: 1,
    invitation: 1,
    release_group: 1,
  });
  expect(await readdir(join(files, 'photos'))).toHaveLength(3);
  const people = await db
    .select({ username: t.appUser.username, hidden: t.appUser.hiddenReason })
    .from(t.appUser);
  expect(people.filter(({ hidden }) => !hidden)).toEqual([{ username: 'admin', hidden: null }]);
  await adminSignsIn();
});

it('empties everything but the administrator', async () => {
  await db.insert(t.appSetting).values({ key: 'registration.open', value: true });
  const settings = await rows(t.appSetting);
  await redis.set('old', '1');
  expect((await run('--all', '--yes')).code).toBe(0);
  expect(await usernames()).toEqual(['admin']);
  for (const table of EMPTIED) expect([getTableName(table), await rows(table)]).toContain(0);
  expect([await rows(t.account), await rows(t.appSetting)]).toEqual([1, settings]);
  expect(await readdir(join(files, 'photos'))).toHaveLength(1);
  expect(await redis.dbsize()).toBe(0);
  await adminSignsIn();
  // Again, with nothing left to delete.
  expect((await run('--all', '--yes')).code).toBe(0);
});
