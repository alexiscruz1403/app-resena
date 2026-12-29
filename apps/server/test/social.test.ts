import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  adminActionsSchema,
  adminReportsSchema,
  hiddenListSchema,
  noticesSchema,
  ownReleaseSchema,
  peopleSchema,
  profileSchema,
  resourceReviewsSchema,
  type Review,
  reviewListSchema,
  reviewPageSchema,
  savedReviewSchema,
} from '@vynlist/shared';
import { eq, sql } from 'drizzle-orm';
import { Redis } from 'ioredis';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFakeSpotify, id } from '../../../e2e/fakes/spotify.js';
import { buildApp } from '../src/app.js';
import { createDb } from '../src/db/client.js';
import * as t from '../src/db/schema.js';
import { deleteExpired } from '../src/modules/auth/cleanup.js';
import { clearAccounts, Client, seedUser } from './accounts-data.js';
import { clearCatalog } from './catalog-data.js';
import { databaseUrl, redisUrl, testEnv } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
const redis = new Redis(redisUrl);
let fake: Awaited<ReturnType<typeof createFakeSpotify>>;
let app: Awaited<ReturnType<typeof buildApp>>;
let files: string;

const ALBUM = id('marea');
const SINGLE = id('mareasingle');
const ARTIST = id('costa');
const song = (n: number, album = 'marea') => id(`${album}x${n}x`);

const NAMES = ['ana', 'lola', 'beto', 'caro', 'dani', 'eli', 'admin'] as const;
type Name = (typeof NAMES)[number];
const people = Object.fromEntries(NAMES.map((name) => [name, new Client(() => app)])) as Record<
  Name,
  Client
>;
const ids = {} as Record<Name, string>;
const { ana, lola, beto, caro, dani, eli, admin } = people;

const act = async (
  client: Client,
  method: 'PUT' | 'DELETE' | 'POST' | 'PATCH',
  url: string,
  body?: object,
) => {
  const response = await client.request(method, `/api${url}`, body);
  expect(response.statusCode, `${method} ${url}: ${response.body}`).toBeLessThan(300);
  return response;
};
const statusOf = async (client: Client, url: string) => (await client.get(`/api${url}`)).statusCode;
const save = async (client: Client, path: string, body: object) =>
  savedReviewSchema.parse(
    (
      await act(client, 'PUT', `/reviews/${path}`, { opId: randomUUID(), version: 0, ...body })
    ).json(),
  );
/** The only song of the single, so its record is complete. Returns the id of the review. */
const rateSingle = async (client: Client, score: number, body: string | null = null) => {
  const { trackId } = ownReleaseSchema.parse(
    (await client.get(`/api/reviews/release/${SINGLE}`)).json(),
  ).songs[0]!;
  const saved = await save(client, `recording/${trackId}`, { score, release: SINGLE });
  const release = saved.release!;
  if (body) await save(client, `release/${SINGLE}`, { body, version: release.version });
  return release.id!;
};
const rateArtist = async (client: Client, score: number, body: string | null = null) =>
  (await save(client, `artist/${ARTIST}`, { score, body })).artist!.id!;
const feedOf = async (client: Client, after?: string) =>
  reviewListSchema.parse(
    (await client.get(`/api/feed${after ? `?after=${encodeURIComponent(after)}` : ''}`)).json(),
  );
const historyOf = async (client: Client, name: Name) =>
  reviewListSchema.parse((await client.get(`/api/profiles/${name}/reviews`)).json());
const profileOf = async (client: Client, name: Name) =>
  profileSchema.parse((await client.get(`/api/profiles/${name}`)).json());
const reviewsOf = async (client: Client, path = `release/${SINGLE}`) =>
  resourceReviewsSchema.parse((await client.get(`/api/resources/${path}/reviews`)).json());
const pageOf = async (client: Client, review: string) =>
  reviewPageSchema.parse((await client.get(`/api/reviews/${review}`)).json());
const noticesOf = async (client: Client) =>
  noticesSchema.parse((await client.get('/api/me/notices')).json());
const reportsOf = async (query = '') =>
  adminReportsSchema.parse((await admin.get(`/api/admin/reports${query}`)).json());
const hiddenOf = async (client: Client) =>
  hiddenListSchema.parse((await client.get('/api/me/hidden')).json()).items;
const idsOf = (reviews: Review[]) => reviews.map((review) => review.id);
const makePublic = (name: Name) =>
  db.update(t.appUser).set({ isPublic: true }).where(eq(t.appUser.username, name));
const follow = (from: Client, to: Name) => act(from, 'PUT', `/following/${to}`);
const hide = async (kind: 'review' | 'comment' | 'profile', target: string, by = lola) => {
  await act(by, 'POST', '/reports', { kind, id: target, reason: 'spam' });
  const [report] = (await reportsOf()).reports;
  await act(admin, 'PATCH', `/admin/reports/${report!.id}`, {
    action: 'hide',
    resolution: 'No es para acá.',
  });
  return report!.id;
};

beforeAll(async () => {
  fake = await createFakeSpotify();
  files = await mkdtemp(join(tmpdir(), 'vynlist-'));
  const index = join(files, 'index.html');
  await writeFile(index, '<html><head><title>Vynlist</title></head><body></body></html>');
  app = await buildApp(
    testEnv({
      CATALOG_ENABLED: 'true',
      SPOTIFY_CLIENT_ID: 'id',
      SPOTIFY_CLIENT_SECRET: 'secret',
      SPOTIFY_API_URL: `${fake.url}/v1`,
      SPOTIFY_ACCOUNTS_URL: fake.url,
      FILES_DIR: files,
      INDEX_HTML: index,
    }),
  );
  await redis.flushdb();
  await clearAccounts(pool);
  for (const name of NAMES) {
    ids[name] = await seedUser(db, name, { role: name === 'admin' ? 'admin' : 'user' });
    await people[name].signIn(name);
  }
});
beforeEach(async () => {
  await redis.flushdb();
  await clearCatalog(pool);
  await pool.query('TRUNCATE user_follow, user_block, content_report, admin_action');
  await pool.query(`UPDATE app_user SET is_public = false, bio = NULL, avatar_url = NULL,
    hidden_reason = NULL, hidden_at = NULL, hidden_seen_at = NULL`);
});
afterAll(async () => {
  await clearCatalog(pool);
  await clearAccounts(pool);
  await app.close();
  await fake.close();
  await rm(files, { recursive: true });
  redis.disconnect();
  await pool.end();
});

/** ana is private: lola follows her, caro asked to, she blocked dani and eli blocked her. */
async function relate(): Promise<void> {
  await follow(lola, 'ana');
  await act(ana, 'PUT', '/follow-requests/lola');
  await follow(caro, 'ana');
  await act(ana, 'PUT', '/blocks/dani');
  await act(eli, 'PUT', '/blocks/ana');
}

describe('who sees what', () => {
  it('every route with something of a person follows the same rule', async () => {
    await relate();
    const review = await rateSingle(ana, 8, 'De ana');
    const photo = await sharp({
      create: { width: 20, height: 20, channels: 3, background: '#a03060' },
    })
      .png()
      .toBuffer();
    const uploaded = await ana.request('PUT', '/api/me/photo', photo, {
      'content-type': 'image/png',
    });

    const seen = { profile: 'full', content: 200, photo: 200, found: true };
    const card = { profile: 'limited', content: 404, photo: 200, found: true };
    const expected: [Client, object][] = [
      [ana, { ...seen, found: false }],
      [lola, seen],
      [beto, card],
      [caro, card],
      [dani, { profile: undefined, content: 404, photo: 404, found: false }],
      [eli, { profile: 'blocked', content: 404, photo: 404, found: false }],
    ];
    for (const [client, { profile, content, photo: ofPhoto, found }] of expected as [
      Client,
      typeof seen,
    ][]) {
      const who = NAMES.find((name) => people[name] === client);
      expect((await client.get('/api/profiles/ana')).json().access, who).toBe(profile);
      for (const url of [
        '/profiles/ana/reviews',
        '/profiles/ana/followers',
        '/profiles/ana/following',
        `/reviews/${review}`,
      ]) {
        expect(await statusOf(client, url), `${who} ${url}`).toBe(content);
      }
      expect((await client.get(uploaded.json().photo)).statusCode, who).toBe(ofPhoto);
      const { people: results } = peopleSchema.parse((await client.get('/api/users?q=ana')).json());
      expect(results.length > 0, who).toBe(found);
      const other = client !== ana && content === 200;
      expect((await reviewsOf(client)).top, who).toHaveLength(other ? 1 : 0);
      expect((await feedOf(client)).reviews, who).toHaveLength(other ? 1 : 0);
      if (client === ana) continue;
      for (const [method, url, body] of [
        ['PUT', `/reviews/${review}/like`, undefined],
        ['POST', `/reviews/${review}/comments`, { body: 'Hola' }],
        ['POST', '/reports', { kind: 'review', id: review, reason: 'spam' }],
      ] as const) {
        const response = await client.request(method, `/api${url}`, body);
        expect(response.statusCode < 300, `${who} ${url}`).toBe(other);
      }
    }
  });

  it('a blocked person gets the same answer as for one that does not exist', async () => {
    await relate();
    const review = await rateSingle(ana, 8);
    for (const [real, invented] of [
      ['/profiles/ana', '/profiles/nadie'],
      ['/profiles/ana/reviews', '/profiles/nadie/reviews'],
      ['/profiles/ana/followers', '/profiles/nadie/followers'],
      [`/reviews/${review}`, `/reviews/${randomUUID()}`],
    ] as const) {
      const response = await dani.get(`/api${real}`);
      expect(response.json(), real).toEqual((await dani.get(`/api${invented}`)).json());
      expect(response.statusCode).toBe(404);
    }
    const following = await dani.request('PUT', '/api/following/ana');
    expect(following.json()).toEqual((await dani.request('PUT', '/api/following/nadie')).json());
  });

  it('a hidden profile is only for its owner', async () => {
    await relate();
    await makePublic('ana');
    const review = await rateSingle(ana, 8, 'De ana');
    await hide('profile', 'ana');
    for (const client of [lola, beto, caro]) {
      expect(await statusOf(client, '/profiles/ana')).toBe(404);
      expect(await statusOf(client, `/reviews/${review}`)).toBe(404);
      expect((await feedOf(client)).reviews).toEqual([]);
      expect((await reviewsOf(client)).top).toEqual([]);
      expect((await client.get('/api/users?q=ana')).json().people).toEqual([]);
      expect((await client.request('PUT', '/api/following/ana')).statusCode).toBe(404);
    }
    expect((await new Client(() => app).get('/api/public/profiles/ana')).statusCode).toBe(404);
    expect(await profileOf(ana, 'ana')).toMatchObject({ hidden: true, counts: { reviews: 1 } });
    const change = await ana.request('PATCH', '/api/me', { isPublic: false });
    expect([change.statusCode, change.json().error]).toEqual([409, 'profile_hidden']);
    // What is not the privacy can be corrected.
    await act(ana, 'PATCH', '/me', { bio: 'Corregida' });
    // Its score still counts, without a name.
    expect((await reviewsOf(lola)).average).toEqual({ score: 8, count: 1 });
  });
});

describe('following', () => {
  it('a public profile is immediate and a private one is a request', async () => {
    await makePublic('beto');
    expect((await follow(lola, 'beto')).json()).toEqual({ follow: 'following' });
    expect((await follow(lola, 'ana')).json()).toEqual({ follow: 'pending' });
    expect((await follow(lola, 'ana')).json()).toEqual({ follow: 'pending' });
    expect(await noticesOf(ana)).toEqual({ requests: 1, hidden: 0, reports: 0 });
    expect(await profileOf(lola, 'ana')).toMatchObject({ access: 'limited', follow: 'pending' });

    await act(ana, 'DELETE', '/follow-requests/lola');
    expect(await profileOf(lola, 'ana')).toMatchObject({ access: 'limited', follow: 'none' });
    await follow(lola, 'ana');
    await act(lola, 'DELETE', '/following/ana');
    expect((await ana.request('PUT', '/api/follow-requests/lola')).statusCode).toBe(404);
    await follow(lola, 'ana');
    await act(ana, 'PUT', '/follow-requests/lola');
    expect(await profileOf(lola, 'ana')).toMatchObject({ access: 'full', follow: 'following' });
    expect(await profileOf(ana, 'lola')).toMatchObject({ access: 'limited', followsMe: true });

    await act(ana, 'DELETE', '/followers/lola');
    expect(await profileOf(lola, 'ana')).toMatchObject({ access: 'limited', follow: 'none' });
    expect((await lola.request('PUT', '/api/following/lola')).json().error).toBe('own_profile');
  });

  it('becoming public accepts the requests, and becoming private keeps the followers', async () => {
    await follow(lola, 'ana');
    await act(ana, 'PATCH', '/me', { isPublic: true });
    expect(await profileOf(lola, 'ana')).toMatchObject({ access: 'full', follow: 'following' });
    await act(ana, 'PATCH', '/me', { isPublic: false });
    expect(await profileOf(lola, 'ana')).toMatchObject({ access: 'full' });
    expect((await follow(beto, 'ana')).json()).toEqual({ follow: 'pending' });
  });

  it('never leaves a request in a profile that became public meanwhile', async () => {
    for (let i = 0; i < 8; i++) {
      await pool.query('TRUNCATE user_follow');
      await pool.query(`UPDATE app_user SET is_public = false`);
      await Promise.all([
        follow(lola, 'ana'),
        follow(beto, 'ana'),
        act(ana, 'PATCH', '/me', { isPublic: true }),
      ]);
      const rows = await db.select().from(t.userFollow);
      expect(rows.map((row) => row.status)).toEqual(['accepted', 'accepted']);
    }
  });

  it('finds people by name or username, without accents, also private ones', async () => {
    await db.update(t.appUser).set({ name: 'Lucía Peña' }).where(eq(t.appUser.username, 'lola'));
    const search = async (q: string) =>
      (await ana.get(`/api/users?q=${encodeURIComponent(q)}`))
        .json()
        .people.map((person: { username: string }) => person.username);
    expect(await search('lucia pena')).toEqual(['lola']);
    expect(await search('@LOLA')).toEqual(['lola']);
    expect(await search('%')).toEqual([]);
    expect(await search('_')).toEqual([]);
    expect(await search('ana')).toEqual([]);
    await follow(ana, 'lola');
    // Without a text, those who are not followed nor asked yet.
    expect((await search('')).toSorted()).toEqual(['admin', 'beto', 'caro', 'dani', 'eli']);
  });
});

describe('blocks', () => {
  it('end what there was between them, both ways, and it does not come back', async () => {
    await makePublic('ana');
    await makePublic('dani');
    await follow(ana, 'dani');
    await follow(dani, 'ana');
    await act(ana, 'PUT', '/blocks/dani');
    await act(ana, 'PUT', '/blocks/dani');
    expect((await ana.get('/api/blocks')).json().people).toMatchObject([{ username: 'dani' }]);
    expect((await dani.get('/api/blocks')).json().people).toEqual([]);
    expect(await profileOf(ana, 'dani')).toEqual({
      access: 'blocked',
      username: 'dani',
      name: 'Nombre de dani',
      photo: null,
    });
    await act(ana, 'DELETE', '/blocks/dani');
    expect(await profileOf(dani, 'ana')).toMatchObject({ access: 'full', follow: 'none' });
    expect(await profileOf(ana, 'dani')).toMatchObject({ follow: 'none' });
  });

  it('following at the same time never survives the block', async () => {
    await makePublic('ana');
    for (let i = 0; i < 8; i++) {
      await pool.query('TRUNCATE user_follow, user_block');
      await Promise.all([
        dani.request('PUT', '/api/following/ana'),
        act(ana, 'PUT', '/blocks/dani'),
      ]);
      expect(await db.select().from(t.userFollow)).toEqual([]);
    }
  });

  it('take their likes, comments and follows from what each one sees', async () => {
    for (const name of ['ana', 'lola', 'dani'] as const) await makePublic(name);
    const review = await rateSingle(lola, 9, 'De lola');
    for (const client of [ana, dani]) {
      await act(client, 'PUT', `/reviews/${review}/like`);
      await act(client, 'POST', `/reviews/${review}/comments`, { body: 'Hola' });
      await follow(client, 'lola');
    }
    await act(ana, 'PUT', '/blocks/dani');
    for (const [client, count] of [
      [ana, 1],
      [dani, 1],
      [lola, 2],
      [beto, 2],
    ] as const) {
      expect(await pageOf(client, review)).toMatchObject({ likes: count, commentCount: count });
      expect((await pageOf(client, review)).comments).toHaveLength(count);
      expect(await profileOf(client, 'lola')).toMatchObject({ counts: { followers: count } });
      const list = (await client.get('/api/profiles/lola/followers')).json();
      expect([list.people.length, list.counts.followers]).toEqual([count, count]);
    }
  });
});

describe('feed', () => {
  /** Reviews of artists that only exist in this test, published when it says. */
  async function publish(name: Name, dates: string[]): Promise<string[]> {
    const created: string[] = [];
    for (const date of dates) {
      const [artist] = await db.insert(t.artist).values({ name: 'Alguien' }).returning();
      const { rows } = await pool.query(
        `INSERT INTO review (user_id, artist_id, score, published_at)
         VALUES ($1, $2, 7, $3) RETURNING id`,
        [ids[name], artist!.id, date],
      );
      created.push(rows[0].id);
    }
    return created;
  }

  it('does not repeat nor skip, with dates a microsecond apart and new ones coming in', async () => {
    await makePublic('ana');
    await follow(lola, 'ana');
    // The same millisecond, and three with the very same date.
    const dates = Array.from(
      { length: 23 },
      (_, i) => `2026-01-05T10:00:00.123${String(Math.max(i, 2)).padStart(3, '0')}Z`,
    );
    const published = await publish('ana', dates);
    const first = await feedOf(lola);
    expect(first.reviews).toHaveLength(10);
    await publish('ana', ['2026-01-06T10:00:00Z']);
    const second = await feedOf(lola, first.next!);
    const third = await feedOf(lola, second.next!);
    expect(third.next).toBeNull();
    const all = [first, second, third].flatMap(({ reviews }) => idsOf(reviews));
    expect(all).toHaveLength(23);
    expect(new Set(all)).toEqual(new Set(published));
    expect(all.slice(0, 20)).toEqual(published.slice(3).reverse());
    expect((await lola.get('/api/feed?after=2026-99-01T00:00:00.000000Z_x')).statusCode).toBe(400);
  });

  it('has complete records once, artists and single songs, but not what came from a record', async () => {
    await makePublic('ana');
    await follow(lola, 'ana');
    const partial = await save(ana, `recording/${song(1)}`, { score: 8, release: ALBUM });
    expect((await feedOf(lola)).reviews).toEqual([]);
    const artist = await rateArtist(ana, 9);
    expect(partial.release).toMatchObject({ rated: 1, total: 12 });
    expect(idsOf((await feedOf(lola)).reviews)).toEqual([artist]);
    // Later edits do not move it, and unfollowing removes everything.
    await save(ana, `artist/${ARTIST}`, { score: 5, version: 1 });
    expect((await feedOf(lola)).reviews).toMatchObject([{ id: artist, score: 5 }]);
    await act(lola, 'DELETE', '/following/ana');
    expect((await feedOf(lola)).reviews).toEqual([]);
  });
});

describe('average and best reviews', () => {
  it('matches a calculation done apart, with partial records, private profiles and blocks', async () => {
    const scores: Record<string, number[]> = {
      ana: [3.7, 9.8, 8, 7.1, 6.6, 9, 10, 1, 5.5, 4.4, 7.7, 8.3],
      beto: [6, 6, 6.1, 7, 7, 7, 8, 8, 8, 9, 9, 9.9],
      dani: [2, 2, 2],
    };
    for (const [name, list] of Object.entries(scores)) {
      for (const [i, score] of list.entries()) {
        await save(people[name as Name], `recording/${song(i + 1)}`, { score, release: ALBUM });
      }
    }
    await act(lola, 'PUT', '/blocks/beto');
    const round = (n: number) => Math.round(n * 100 + 1e-9) / 100;
    const mean = (list: number[]) => round(list.reduce((a, b) => a + b, 0) / list.length);
    const average = {
      score: round((mean(scores['ana']!) + mean(scores['beto']!)) / 2),
      count: 2,
    };
    for (const client of [ana, lola, dani]) {
      expect((await reviewsOf(client, `release/${ALBUM}`)).average).toEqual(average);
    }
    // The single shares its only song with the album, and nobody opened it.
    expect((await reviewsOf(lola)).average).toEqual({ score: round((3.7 + 6 + 2) / 3), count: 3 });
    await rateArtist(ana, 9);
    await rateArtist(beto, 6.5);
    expect((await reviewsOf(lola, `artist/${ARTIST}`)).average).toEqual({ score: 7.75, count: 2 });
    expect((await reviewsOf(lola, `release/${id('arena')}`)).average).toBeNull();
  });

  it('orders the reviews with a text by likes and then by date', async () => {
    for (const name of ['ana', 'beto', 'caro', 'dani'] as const) await makePublic(name);
    const first = await rateArtist(ana, 9, 'Primera');
    const second = await rateArtist(beto, 8, 'Segunda');
    await rateArtist(caro, 7);
    const liked = await rateArtist(dani, 6, 'Con votos');
    await act(ana, 'PUT', `/reviews/${liked}/like`);
    const top = async (client: Client) => idsOf((await reviewsOf(client, `artist/${ARTIST}`)).top);
    expect(await top(lola)).toEqual([liked, second, first]);
    // Never the own one.
    expect(await top(beto)).toEqual([liked, first]);
    // Without the likes of who is blocked.
    await act(lola, 'PUT', '/blocks/ana');
    expect(await top(lola)).toEqual([liked, second]);
    expect((await reviewsOf(lola, `artist/${ARTIST}`)).top[0]).toMatchObject({ likes: 0 });
  });

  it('puts each complete record in only one list', async () => {
    const releases = Array.from({ length: 7 }, (_, i) => i + 1);
    for (const n of releases) {
      const [release] = await db
        .insert(t.releaseGroup)
        .values({ title: `Disco ${n}`, kind: 'single', trackCount: 1 })
        .returning();
      await db.insert(t.review).values({
        userId: ids.ana,
        releaseGroupId: release!.id,
        score: n,
        tracksRated: 1,
        publishedAt: new Date(2026, 0, n),
      });
    }
    const profile = await profileOf(ana, 'ana');
    expect(profile).toMatchObject({ counts: { reviews: 7 } });
    if (profile.access !== 'full') throw new Error('not full');
    expect(profile.best.map(({ score }) => score)).toEqual([7, 6, 5, 4, 3]);
    expect(profile.worst.map(({ title }) => title)).toEqual(['Disco 1', 'Disco 2']);
  });
});

describe('likes and comments', () => {
  it('one like for each person, never to the own review', async () => {
    await makePublic('ana');
    const review = await rateSingle(ana, 8);
    await act(lola, 'PUT', `/reviews/${review}/like`);
    const again = await act(lola, 'PUT', `/reviews/${review}/like`);
    expect(again.json()).toEqual({ likes: 1, liked: true });
    expect(await pageOf(ana, review)).toMatchObject({ likes: 1, liked: false });
    expect((await ana.request('PUT', `/api/reviews/${review}/like`)).json().error).toBe(
      'own_review',
    );
    const undone = await act(lola, 'DELETE', `/reviews/${review}/like`);
    expect(undone.json()).toEqual({ likes: 0, liked: false });
  });

  it('only their author changes or deletes a comment', async () => {
    await makePublic('ana');
    const review = await rateSingle(ana, 8);
    const comment = (
      await act(lola, 'POST', `/reviews/${review}/comments`, { body: ' Qué disco ' })
    ).json();
    expect(comment).toMatchObject({ body: 'Qué disco', edited: false, isMine: true });
    const path = `/api/comments/${comment.id}`;
    expect((await ana.request('PATCH', path, { body: 'Otra cosa' })).statusCode).toBe(404);
    await ana.request('DELETE', path);
    const edited = await act(lola, 'PATCH', `/comments/${comment.id}`, { body: 'Discazo' });
    expect(edited.json()).toMatchObject({ body: 'Discazo', edited: true });
    expect((await pageOf(ana, review)).comments).toMatchObject([
      { body: 'Discazo', edited: true, isMine: false, author: { username: 'lola' } },
    ]);
    await act(lola, 'DELETE', `/comments/${comment.id}`);
    expect((await pageOf(ana, review)).comments).toEqual([]);
    const long = await lola.request('POST', `/api/reviews/${review}/comments`, {
      body: 'x'.repeat(1001),
    });
    expect(long.statusCode).toBe(400);
  });

  it('go with the review of a record, and wait a while for a song or an artist', async () => {
    await makePublic('ana');
    const react = async (review: string) => {
      await act(lola, 'PUT', `/reviews/${review}/like`);
      await act(lola, 'POST', `/reviews/${review}/comments`, { body: 'Hola' });
    };
    const single = await rateSingle(ana, 8, 'Un texto');
    await react(single);
    // Saving it without a text is not deleting it.
    const [row] = await db.select().from(t.review).where(eq(t.review.id, single));
    const version = (await save(ana, `release/${SINGLE}`, { version: row!.version })).version;
    expect(await pageOf(lola, single)).toMatchObject({ likes: 1, commentCount: 1 });
    await act(ana, 'DELETE', `/reviews/release/${SINGLE}?opId=${randomUUID()}&version=${version}`);
    expect(await pageOf(lola, single)).toMatchObject({ score: 8, likes: 0, commentCount: 0 });

    const artist = await rateArtist(ana, 9);
    await react(artist);
    const remove = (from: number) =>
      act(ana, 'DELETE', `/reviews/artist/${ARTIST}?opId=${randomUUID()}&version=${from}`);
    await remove(1);
    await deleteExpired(db);
    await save(ana, `artist/${ARTIST}`, { score: 9, version: 2 });
    expect(await pageOf(lola, artist)).toMatchObject({ likes: 1, commentCount: 1 });
    await remove(3);
    await pool.query(`UPDATE review SET deleted_at = now() - interval '6 minutes'
      WHERE deleted_at IS NOT NULL`);
    await save(ana, `artist/${ARTIST}`, { score: 9, version: 4 });
    expect(await pageOf(lola, artist)).toMatchObject({ likes: 0, commentCount: 0 });
  });
});

describe('reports', () => {
  it('one open for each person and content, and never of the own', async () => {
    await makePublic('ana');
    const review = await rateSingle(ana, 8, 'Algo feo');
    const report = (client: Client, body: object) =>
      client.request('POST', '/api/reports', { id: review, kind: 'review', ...body });
    expect((await report(lola, { reason: 'impersonation' })).statusCode).toBe(400);
    expect((await report(lola, { reason: 'other', details: 'x'.repeat(501) })).statusCode).toBe(
      400,
    );
    const both = await Promise.all([
      report(lola, { reason: 'spam', details: ' Molesta ' }),
      report(lola, { reason: 'other' }),
    ]);
    expect(both.map((response) => response.statusCode).toSorted()).toEqual([204, 409]);
    expect((await report(beto, { reason: 'copied' })).statusCode).toBe(204);
    expect((await report(ana, { reason: 'spam' })).json().error).toBe('own_content');
    expect(await noticesOf(admin)).toMatchObject({ reports: 2 });
    expect(await noticesOf(ana)).toEqual({ requests: 0, hidden: 0, reports: 0 });
    const { reports, counts } = await reportsOf('?kind=review');
    expect(counts).toEqual({ open: 2, resolved: 0 });
    expect(reports[0]).toMatchObject({
      kind: 'review',
      reason: 'copied',
      reporter: { username: 'beto' },
      author: { username: 'ana' },
      text: 'Algo feo',
      review: { title: 'Marea Baja' },
    });
    expect((await reportsOf('?kind=profile')).reports).toEqual([]);
    expect((await lola.get('/api/admin/reports')).statusCode).toBe(403);
  });

  it('hiding answers every report, only its author sees it, and it can come back', async () => {
    await makePublic('ana');
    const review = await rateSingle(ana, 8, 'Algo feo');
    await follow(lola, 'ana');
    await act(beto, 'POST', '/reports', { kind: 'review', id: review, reason: 'spam' });
    const report = await hide('review', review);
    expect((await reportsOf()).counts).toEqual({ open: 0, resolved: 2 });

    for (const client of [lola, beto, admin]) {
      expect(await statusOf(client, `/reviews/${review}`)).toBe(404);
      expect((await historyOf(client, 'ana')).reviews).toEqual([]);
      expect((await reviewsOf(client)).top).toEqual([]);
      expect(await profileOf(client, 'ana')).toMatchObject({ counts: { reviews: 0 }, best: [] });
    }
    expect((await feedOf(lola)).reviews).toEqual([]);
    expect((await reviewsOf(lola)).average).toEqual({ score: 8, count: 1 });
    expect((await historyOf(ana, 'ana')).reviews).toMatchObject([{ id: review, hidden: true }]);
    expect(await pageOf(ana, review)).toMatchObject({ hidden: true });

    expect(await noticesOf(ana)).toMatchObject({ hidden: 1 });
    const [item] = await hiddenOf(ana);
    expect(item).toMatchObject({ kind: 'review', text: 'Algo feo', reason: 'No es para acá.' });
    // Nothing says that there was a report, nor who did it.
    expect(JSON.stringify(item)).not.toMatch(/report|lola"|beto/);
    await act(ana, 'PUT', '/me/hidden/seen');
    expect(await noticesOf(ana)).toMatchObject({ hidden: 0 });

    // Changing it, or deleting it and writing it again, does not show it.
    const [row] = await db.select().from(t.review).where(eq(t.review.id, review));
    const saved = await act(
      ana,
      'DELETE',
      `/reviews/release/${SINGLE}?opId=${randomUUID()}&version=${row!.version}`,
    );
    await save(ana, `release/${SINGLE}`, { body: 'Otra', version: saved.json().version });
    expect(await statusOf(lola, `/reviews/${review}`)).toBe(404);

    const patch = (body: object) => admin.request('PATCH', `/api/admin/reports/${report}`, body);
    expect((await patch({ action: 'dismiss', resolution: 'x' })).statusCode).toBe(409);
    expect((await patch({ action: 'restore' })).json()).toMatchObject({
      status: 'dismissed',
      resolution: 'Se volvió a mostrar.',
    });
    expect(await pageOf(lola, review)).toMatchObject({ hidden: false, body: 'Otra' });
    expect(await hiddenOf(ana)).toEqual([]);
    const { actions } = adminActionsSchema.parse(
      (await admin.get('/api/admin/platform/actions')).json(),
    );
    expect(actions).toMatchObject([
      { action: 'content_restored', content: 'review', username: 'ana' },
      { action: 'content_hidden', content: 'review', username: 'ana' },
    ]);
  });

  it('a hidden comment and a hidden song are only for who wrote them', async () => {
    await makePublic('ana');
    await makePublic('dani');
    const saved = await save(ana, `recording/${song(1)}`, {
      score: 4,
      body: 'Feo',
      release: ALBUM,
    });
    const [ofSong, release] = [saved.release!.songs[0]!.id!, saved.release!.id!];
    await hide('review', ofSong);
    expect((await pageOf(lola, release)).songs![0]).toMatchObject({
      id: null,
      score: null,
      body: null,
    });
    expect((await pageOf(ana, release)).songs![0]).toMatchObject({ id: ofSong, body: 'Feo' });

    const comment = (
      await act(dani, 'POST', `/reviews/${release}/comments`, { body: 'Insulto' })
    ).json().id as string;
    await hide('comment', comment);
    expect(await pageOf(ana, release)).toMatchObject({ comments: [], commentCount: 0 });
    expect((await pageOf(dani, release)).comments).toMatchObject([{ hidden: true }]);
    expect(await hiddenOf(dani)).toMatchObject([{ kind: 'comment', review: { id: release } }]);
    await act(dani, 'PATCH', `/comments/${comment}`, { body: 'Perdón' });
    expect((await pageOf(ana, release)).comments).toEqual([]);
    // Blocked, not even the title of what was commented.
    await act(ana, 'PUT', '/blocks/dani');
    expect(await hiddenOf(dani)).toMatchObject([{ text: 'Perdón', review: null }]);
    await act(dani, 'DELETE', `/comments/${comment}`);
    expect(await hiddenOf(dani)).toEqual([]);
    expect((await reportsOf('?status=resolved&kind=comment')).reports).toEqual([]);
  });

  it('dismissing closes only that one, and the administrator sees who blocked them', async () => {
    await db.update(t.appUser).set({ bio: 'Mi bio' }).where(eq(t.appUser.username, 'ana'));
    await act(ana, 'PUT', '/blocks/admin');
    for (const client of [lola, beto]) {
      await act(client, 'POST', '/reports', { kind: 'profile', id: 'ana', reason: 'harassment' });
    }
    const { reports } = await reportsOf();
    expect(reports[0]).toMatchObject({ text: 'Mi bio', review: null });
    const url = `/admin/reports/${reports[0]!.id}`;
    expect((await admin.request('PATCH', `/api${url}`, { action: 'hide' })).statusCode).toBe(400);
    await act(admin, 'PATCH', url, { action: 'dismiss', resolution: 'Está bien.' });
    expect((await reportsOf()).counts).toEqual({ open: 1, resolved: 1 });
    expect(await profileOf(lola, 'ana')).toMatchObject({ access: 'limited' });
    // The same person can report it again.
    await act(beto, 'POST', '/reports', { kind: 'profile', id: 'ana', reason: 'spam' });
  });

  it('are deleted after a year, unless the content is still hidden', async () => {
    await makePublic('ana');
    const review = await rateSingle(ana, 8, 'Algo feo');
    const hidden = await hide('review', review);
    await act(lola, 'POST', '/reports', { kind: 'profile', id: 'ana', reason: 'spam' });
    const [profile] = (await reportsOf()).reports;
    await act(admin, 'PATCH', `/admin/reports/${profile!.id}`, {
      action: 'dismiss',
      resolution: 'Está bien.',
    });
    const age = (days: number) =>
      db.execute(sql`WITH r AS (
        UPDATE content_report SET resolved_at = now() - make_interval(days => ${days})
      ) UPDATE admin_action SET created_at = now() - make_interval(days => ${days})`);
    await age(360);
    await deleteExpired(db);
    expect(await db.$count(t.contentReport)).toBe(2);
    expect(await db.$count(t.adminAction)).toBe(2);
    await age(367);
    await deleteExpired(db);
    expect((await db.select().from(t.contentReport)).map((row) => row.id)).toEqual([hidden]);
    expect(await db.$count(t.adminAction)).toBe(0);
  });
});

describe('shared link', () => {
  const visitor = new Client(() => app);
  const page = async (username: string) => (await visitor.get(`/profile/${username}`)).body;

  it('shows the card of a public profile, and nothing about the others', async () => {
    const nobody = await page('nadie');
    expect(await page('ana')).toBe(nobody);
    expect(await page('%3Cscript%3E')).toBe(nobody);
    await db
      .update(t.appUser)
      .set({ isPublic: true, name: '<b>"Ana" $& María</b>', bio: 'Privada' })
      .where(eq(t.appUser.username, 'ana'));
    const shared = await page('ana');
    expect(shared).toContain(
      'property="og:title" content="&lt;b&gt;&quot;Ana&quot; $&amp; María&lt;/b&gt;"',
    );
    expect(shared).toContain('content="http://localhost:4203/profile/ana"');
    expect(shared).not.toMatch(/Privada|og:image/);
    expect((await visitor.get('/api/public/profiles/ana')).json()).toEqual({
      username: 'ana',
      name: '<b>"Ana" $& María</b>',
      photo: null,
    });
    expect((await visitor.get('/api/public/profiles/ana/photo')).statusCode).toBe(404);
  });

  it('serves the photo as a JPEG only while the profile is public', async () => {
    const photo = await sharp({
      create: { width: 20, height: 20, channels: 3, background: '#a03060' },
    })
      .png()
      .toBuffer();
    await ana.request('PUT', '/api/me/photo', photo, { 'content-type': 'image/png' });
    const path = '/api/public/profiles/ana/photo';
    expect((await visitor.get(path)).statusCode).toBe(404);
    await makePublic('ana');
    expect(await page('ana')).toMatch(/og:image" content="http:\/\/localhost:4203\/api\/public/);
    const served = await visitor.get(path);
    expect((await sharp(served.rawPayload).metadata()).format).toBe('jpeg');
    await db.update(t.appUser).set({ name: 'Nombre de ana' }).where(eq(t.appUser.username, 'ana'));
  });
});
