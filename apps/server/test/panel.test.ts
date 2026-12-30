import {
  adminAccountsSchema,
  type AdminSummary,
  adminSummarySchema,
  duplicatesSchema,
  platformSchema,
} from '@vinlist/shared';
import { sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeResend } from '../../../e2e/fakes/resend.js';
import { buildApp } from '../src/app.js';
import { createDb } from '../src/db/client.js';
import * as t from '../src/db/schema.js';
import { alertProblems } from '../src/jobs/alerts.js';
import { checkCovers } from '../src/jobs/cover-check.js';
import { Mailer } from '../src/lib/mailer.js';
import { Services } from '../src/lib/services.js';
import { clearAccounts, Client, lastEmail, seedUser } from './accounts-data.js';
import { clearCatalog } from './catalog-data.js';
import { databaseUrl, redisUrl, testEnv } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
const redis = new Redis(redisUrl);
let app: Awaited<ReturnType<typeof buildApp>>;
let admin: Client;
let ana: string;
let lola: string;

const clearSignals = () =>
  pool.query(`DELETE FROM app_setting WHERE key ~ '^(alert|backup|worker)[.]'`);

beforeEach(async () => {
  await redis.flushdb();
  await clearAccounts(pool);
  await clearCatalog(pool);
  await clearSignals();
  app = await buildApp(testEnv());
  await vi.waitFor(() => expect(app.redis.status).toBe('ready'), 5_000);
  await seedUser(db, 'admin', { role: 'admin' });
  ana = await seedUser(db, 'ana');
  lola = await seedUser(db, 'lola');
  admin = await new Client(() => app).signIn('admin');
});
afterEach(() => app.close());
afterAll(async () => {
  await clearAccounts(pool);
  await clearCatalog(pool);
  await clearSignals();
  redis.disconnect();
  await pool.end();
});

it('is closed for everyone else', async () => {
  const client = await new Client(() => app).signIn('ana');
  const { paths } = (await client.get('/api/openapi.json')).json() as {
    paths: Record<string, Record<string, unknown>>;
  };
  const routes = Object.entries(paths)
    .filter(([path]) => path.startsWith('/api/admin'))
    .flatMap(([path, methods]) => Object.keys(methods).map((method) => [method, path] as const));
  expect(routes.length).toBeGreaterThan(15);
  for (const [method, path] of routes) {
    const url = path.replace(/\{\w+\}/, crypto.randomUUID());
    const { statusCode } = await client.request(method.toUpperCase() as 'GET', url);
    expect([method, path, statusCode]).toEqual([method, path, 403]);
  }
});

const release = async (
  title: string | null,
  values: Partial<typeof t.releaseGroup.$inferInsert> = {},
) => {
  const [row] = await db
    .insert(t.releaseGroup)
    .values({ title, kind: 'album', trackCount: 1, ...values })
    .returning();
  return row!.id;
};
const artist = async (name: string) =>
  (await db.insert(t.artist).values({ name }).returning())[0]!.id;
const addGenres = async (releaseGroupId: string, ...names: string[]) => {
  for (const [position, name] of names.entries()) {
    const [row] = await db
      .insert(t.genre)
      .values({ name })
      .onConflictDoUpdate({ target: t.genre.name, set: { name } })
      .returning();
    await db.insert(t.resourceGenre).values({ genreId: row!.id, releaseGroupId, position });
  }
};

describe('the summary', () => {
  /** A moment of Argentina, some days ago. */
  const at = (days: number, time: string) =>
    sql`(((now() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date - ${days}::int)::text || ${` ${time}`})::timestamp
      AT TIME ZONE 'America/Argentina/Buenos_Aires'`;
  const review = async (
    userId: string,
    releaseGroupId: string,
    days: number,
    extra: object = {},
  ) => {
    const [row] = await db
      .insert(t.review)
      .values({
        userId,
        releaseGroupId,
        score: 8,
        createdAt: at(days, '00:30'),
        publishedAt: at(days, '00:30'),
        ...extra,
      })
      .returning();
    return row!.id;
  };
  const read = async (days?: number): Promise<AdminSummary> => {
    const response = await admin.get(`/api/admin/summary${days ? `?days=${days}` : ''}`);
    expect(response.statusCode, response.body).toBe(200);
    return adminSummarySchema.parse(response.json());
  };

  it('counts what happened in the period, and in the one before', async () => {
    const [one, two, three] = [await release('Uno'), await release('Dos'), await release(null)];
    await addGenres(one, 'rock', 'jazz');
    await addGenres(two, 'jazz');
    const id = await review(ana, one, 6, { score: 9.95 });
    await review(lola, one, 0, { score: 7.04, createdAt: at(20, '10:00') });
    await review(ana, two, 3, { score: 7.96 });
    await review(ana, three, 0, { score: 1 });
    // The last minute of the day before the period, and out of both.
    await review(lola, two, 7, { publishedAt: at(7, '23:59:59'), createdAt: at(7, '23:59:59') });
    await review(lola, three, 14);
    // Neither a deleted one nor one that is not complete counts.
    const four = await release('Cuatro');
    await review(ana, four, 1, { deletedAt: new Date() });
    await db.insert(t.reviewComment).values([
      { reviewId: id, userId: lola, body: 'Hoy' },
      { reviewId: id, userId: lola, body: 'Antes', createdAt: at(10, '12:00') },
      { reviewId: id, userId: lola, body: 'Antes', createdAt: at(13, '00:00') },
    ]);

    const summary = await read(7);
    expect(summary).toMatchObject({
      days: 7,
      reviews: { now: 4, before: 1 },
      comments: { now: 1, before: 2 },
      people: { now: 2, before: 1 },
      accounts: 3,
      openReports: 0,
    });
    expect(summary.activity).toHaveLength(7);
    expect(summary.activity.map(({ reviews }) => reviews)).toEqual([1, 0, 0, 1, 0, 0, 2]);
    expect(summary.activity.map(({ people }) => people)).toEqual([1, 0, 0, 1, 0, 0, 2]);
    const today = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'America/Argentina/Buenos_Aires',
    }).format(new Date());
    expect(summary.activity.at(-1)).toMatchObject({ from: today, to: today });
    // With one decimal, 9.95 is a 10 and 7.96 is an 8.
    expect(summary.scores).toEqual([1, 0, 0, 0, 0, 0, 1, 1, 0, 1]);
    expect(summary.genres).toEqual([
      { name: 'rock', reviews: 2 },
      { name: 'jazz', reviews: 1 },
      { name: null, reviews: 1 },
    ]);
    expect(summary.top[0]).toMatchObject({ publicId: one, title: 'Uno', reviews: 2, average: 8.5 });
    expect(summary.top).toHaveLength(3);
  });

  it('puts the weeks of 90 days together without losing any', async () => {
    const [one, two] = [await release('Uno'), await release('Dos')];
    await review(ana, one, 89);
    await review(ana, two, 0);
    await review(lola, one, 90);
    const { activity, reviews } = await read(90);
    expect(activity).toHaveLength(13);
    expect(reviews).toEqual({ now: 2, before: 1 });
    expect(activity.reduce((total, week) => total + week.reviews, 0)).toBe(2);
    for (const [n, week] of activity.slice(1).entries()) {
      const after = new Date(Date.parse(activity[n]!.to) + 86_400_000).toISOString().slice(0, 10);
      expect(week.from).toBe(after);
    }
  });

  it('is empty without activity, and only accepts its periods', async () => {
    expect(await read()).toMatchObject({ days: 30, reviews: { now: 0, before: 0 }, top: [] });
    expect((await admin.get('/api/admin/summary?days=8')).statusCode).toBe(400);
  });

  it('is calculated every few minutes, except the open reports', async () => {
    await read(7);
    await review(ana, await release('Uno'), 0);
    await db.insert(t.contentReport).values({ reporterId: ana, profileId: lola, reason: 'spam' });
    expect(await read(7)).toMatchObject({ reviews: { now: 0 }, openReports: 1 });
  });
});

describe('the records', () => {
  it('can be filtered by what they lack', async () => {
    const whole = await release('Completo', { mbid: crypto.randomUUID(), hasCover: true });
    await addGenres(whole, 'rock');
    await release('Sin tapa', { mbid: crypto.randomUUID(), hasCover: false });
    await release('A mano');
    const onlySpotify = await release(null);
    await db.insert(t.externalRef).values({
      provider: 'spotify',
      kind: 'release_group',
      externalId: 'x'.repeat(22),
      releaseGroupId: onlySpotify,
    });
    await db.insert(t.review).values({
      userId: ana,
      releaseGroupId: whole,
      score: 8,
      publishedAt: new Date(),
    });
    const list = async (query = '') =>
      (await admin.get(`/api/admin/resources/releases${query}`)).json();
    const names = (page: { releases: { title: string | null }[] }) =>
      page.releases.map(({ title }) => title);

    const all = await list();
    expect(all).toMatchObject({ counts: { all: 4, genre: 3, cover: 2, musicbrainz: 2 } });
    expect(names(all)).toEqual(['A mano', 'Sin tapa', null, 'Completo']);
    expect(all.releases[0]).toMatchObject({ missing: ['genre', 'cover', 'musicbrainz'] });
    expect(all.releases[3]).toMatchObject({ missing: [], reviews: 1 });
    expect(names(await list('?missing=cover'))).toEqual(['A mano', 'Sin tapa']);
    expect(names(await list('?missing=genre&q=tapa'))).toEqual(['Sin tapa']);
    expect((await admin.get('/api/admin/resources/releases?missing=x')).statusCode).toBe(400);
  });

  it('come in pages', async () => {
    for (let n = 10; n < 45; n++) await release(`Disco ${n}`);
    const read = async (offset: number) =>
      (await admin.get(`/api/admin/resources/releases?offset=${offset}`)).json();
    const first = await read(0);
    const second = await read(first.nextOffset);
    expect([first.releases.length, second.releases.length, second.nextOffset]).toEqual([
      30,
      5,
      null,
    ]);
    expect(new Set([...first.releases, ...second.releases].map(({ id }) => id)).size).toBe(35);
  });

  it('know if they have a cover, and ask again only for what can change', async () => {
    const [yes, no, down] = ['1', '2', '3'].map(
      (n) => n.repeat(8) + '-1111-4111-8111-111111111111',
    );
    await release('Sí', { mbid: yes! });
    await release('Sí, otra edición', { mbid: yes! });
    await release('No', { mbid: no! });
    await release('Sin saber', { mbid: down! });
    await release('A mano');
    const asked: string[] = [];
    const covers = {
      exists: async (mbid: string) => {
        asked.push(mbid);
        return mbid === down ? undefined : mbid === yes;
      },
    };
    const check = async () => {
      asked.length = 0;
      await checkCovers(db, covers, new AbortController().signal, 0);
      return [...asked];
    };
    expect(await check()).toEqual([yes, no, down]);
    const rows = await db.select().from(t.releaseGroup).orderBy(t.releaseGroup.title);
    expect(rows.map(({ title, hasCover }) => [title, hasCover])).toEqual(
      expect.arrayContaining([
        ['Sí', true],
        ['Sí, otra edición', true],
        ['No', false],
        ['Sin saber', null],
        ['A mano', null],
      ]),
    );
    expect(await check()).toEqual([down]);
    await db.update(t.releaseGroup).set({ coverCheckedAt: sql`now() - interval '31 days'` });
    expect(await check()).toEqual([no]);
  });
});

describe('repeated songs', () => {
  const song = async (
    artistId: string,
    releases: string[],
    values: typeof t.recording.$inferInsert,
  ) => {
    const [row] = await db.insert(t.recording).values(values).returning();
    await db.insert(t.artistCredit).values({ artistId, recordingId: row!.id, position: 0 });
    for (const releaseGroupId of releases) {
      const { length } = await db
        .select()
        .from(t.track)
        .where(sql`release_group_id = ${releaseGroupId}`);
      await db
        .insert(t.track)
        .values({ releaseGroupId, disc: 1, position: length + 1, recordingId: row!.id });
    }
    return row!.id;
  };
  const find = async () =>
    duplicatesSchema.parse((await admin.get('/api/admin/resources/duplicates')).json());

  it('are proposed only when they could be the same', async () => {
    const [costa, otra] = [await artist('Costa'), await artist('Otra')];
    const [one, two] = [await release('Uno'), await release('Dos')];
    const minutes = (ms: number) => ({ durationMs: 180_000 + ms });
    const isrc = 'ARAAA0000001';
    const known = await song(costa, [one], { title: 'Muelle Viejo', isrc, ...minutes(0) });
    const same = await song(costa, [two], { title: 'muelle viejo!', ...minutes(2_500) });
    // Another length, another artist, another code, and twice in the same record.
    await song(costa, [two], { title: 'Muelle viejo', isrc: 'ARAAA0000002', ...minutes(60_000) });
    await song(otra, [two], { title: 'Muelle viejo', ...minutes(0) });
    await song(costa, [one], { title: 'Intermedio', ...minutes(0) });
    await song(costa, [one], { title: 'Intermedio', ...minutes(0) });
    expect(await find()).toEqual({
      total: 1,
      duplicates: [
        {
          keep: {
            id: known,
            title: 'Muelle Viejo',
            artist: 'Costa',
            releases: ['Uno'],
            durationMs: 180_000,
          },
          remove: {
            id: same,
            title: 'muelle viejo!',
            artist: 'Costa',
            releases: ['Dos'],
            durationMs: 182_500,
          },
        },
      ],
    });
  });

  it('are not proposed again once they are said to be different', async () => {
    const costa = await artist('Costa');
    const one = await song(costa, [], { title: 'Igual' });
    const other = await song(costa, [], { title: 'Igual', isrc: 'ARAAA0000003' });
    expect((await find()).total).toBe(1);
    const say = (body: object) => admin.post('/api/admin/resources/recordings/distinct', body);
    expect((await say({ one, other })).statusCode).toBe(204);
    expect((await say({ one: other, other: one })).statusCode).toBe(204);
    expect((await find()).total).toBe(0);
    expect((await say({ one, other: crypto.randomUUID() })).statusCode).toBe(404);
    expect((await say({ one, other: one })).statusCode).toBe(400);
    const { actions } = (await admin.get('/api/admin/platform/actions')).json();
    expect(actions).toMatchObject([{ action: 'recordings_distinct', title: 'Igual' }]);

    const merge = { keep: other, remove: one };
    expect((await admin.post('/api/admin/resources/recordings/merge', merge)).statusCode).toBe(204);
    expect(await db.select().from(t.distinctRecording)).toEqual([]);
  });
});

describe('the platform', () => {
  const read = async () => platformSchema.parse((await admin.get('/api/admin/platform')).json());
  const stateOf = async (service: string) =>
    (await read()).services.find((row) => row.service === service);

  it('says how each service did the last time', async () => {
    expect((await read()).services.map(({ service, state }) => [service, state])).toEqual([
      ['database', 'ok'],
      ['cache', 'ok'],
      ['worker', 'unknown'],
      ['spotify', 'unknown'],
      ['musicbrainz', 'unknown'],
      ['listenbrainz', 'unknown'],
      ['coverart', 'unknown'],
      ['resend', 'unknown'],
      ['backup', 'unknown'],
    ]);
    const report = new Services(redis).reporter('spotify');
    report(403);
    await vi.waitFor(async () =>
      expect(await stateOf('spotify')).toMatchObject({ state: 'failing', status: 403 }),
    );
    report(404);
    await vi.waitFor(async () =>
      expect(await stateOf('spotify')).toMatchObject({ state: 'ok', status: null }),
    );
    report(null);
    await vi.waitFor(async () =>
      expect(await stateOf('spotify')).toMatchObject({ state: 'failing', status: null }),
    );
    // What `deploy/backup.sh` writes.
    await pool.query(`INSERT INTO app_setting (key, value) VALUES ('backup.last', 'true')`);
    expect(await stateOf('backup')).toMatchObject({ state: 'ok' });
    await pool.query(
      `UPDATE app_setting SET updated_at = now() - interval '27 hours' WHERE key = 'backup.last'`,
    );
    expect(await stateOf('backup')).toMatchObject({ state: 'failing' });
  });

  it('lists the accounts, the administrator first', async () => {
    await seedUser(db, 'nueva', { emailVerified: false });
    const response = await admin.get('/api/admin/platform/accounts');
    const { accounts } = adminAccountsSchema.parse(response.json());
    expect(accounts.map(({ username, role, confirmed }) => [username, role, confirmed])).toEqual([
      ['admin', 'admin', true],
      ['ana', 'user', true],
      ['lola', 'user', true],
      ['nueva', 'user', false],
    ]);
    expect(response.body).not.toContain('@example.com');
  });

  it('empties what is of Spotify and nothing else', async () => {
    for (let n = 0; n < 1200; n++) await redis.set(`spotify:3:release:${n}`, '{}');
    await redis.set('mb:2:recommend:x', '{}');
    await redis.set('limit:search:x', '1');
    const response = await admin.request('DELETE', '/api/admin/platform/spotify-cache');
    expect(response.json()).toEqual({ deleted: 1200 });
    expect(await redis.keys('spotify:*')).toEqual([]);
    expect(await redis.exists('mb:2:recommend:x', 'limit:search:x')).toBe(2);
    const { actions } = (await admin.get('/api/admin/platform/actions')).json();
    expect(actions[0]).toMatchObject({ action: 'cache_emptied' });
  });
});

it('tells the administrator about each problem once a day', async () => {
  const mailbox = await createFakeResend();
  const services = new Services(redis);
  const mailer = new Mailer({
    apiKey: 'x',
    url: mailbox.url,
    from: 'x@example.com',
    log: app.log,
  });
  const check = () =>
    alertProblems({ db, services, mailer, publicUrl: 'https://vinlist.example.com' });
  try {
    // Nothing is wrong when there was never a backup: it is a new installation.
    await check();
    await pool.query(`INSERT INTO app_setting (key, value, updated_at)
      VALUES ('backup.last', 'true', now() - interval '30 hours')`);
    await check();
    const email = await lastEmail(mailbox, 'admin');
    expect(email.subject).toBe('El respaldo no se hizo · Vinlist');
    expect(email.text).toContain('https://vinlist.example.com/admin/platform');

    services.reporter('spotify')(403);
    await vi.waitFor(async () => expect(await services.last('spotify')).not.toBeNull());
    await check();
    expect((await lastEmail(mailbox, 'admin', 2)).subject).toContain('Spotify');
    await check();
    await pool.query(`UPDATE app_setting SET updated_at = now() - interval '24 hours'
      WHERE key = 'alert.backup'`);
    await check();
    expect((await lastEmail(mailbox, 'admin', 3)).subject).toContain('respaldo');
  } finally {
    mailer.close();
    await mailbox.close();
  }
});
