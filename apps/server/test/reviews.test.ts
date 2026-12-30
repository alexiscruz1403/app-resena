import { randomUUID } from 'node:crypto';
import {
  currentReleaseSchema,
  ownArtistSchema,
  ownReleaseSchema,
  reviewConflictSchema,
  reviewPageSchema,
  savedReviewSchema,
} from '@vinlist/shared';
import { eq, isNotNull } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createFakeSpotify, id } from '../../../e2e/fakes/spotify.js';
import { buildApp } from '../src/app.js';
import { createDb } from '../src/db/client.js';
import * as t from '../src/db/schema.js';
import { clearAccounts, Client, seedUser } from './accounts-data.js';
import { clearCatalog, seedRelease } from './catalog-data.js';
import { databaseUrl, redisUrl, testEnv } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
const redis = new Redis(redisUrl);
let fake: Awaited<ReturnType<typeof createFakeSpotify>>;
let app: Awaited<ReturnType<typeof buildApp>>;
const ana = new Client(() => app);
const beto = new Client(() => app);

const ALBUM = id('marea');
const SINGLE = id('mareasingle');
const song = (n: number, album = 'marea') => id(`${album}x${n}x`);

type Body = Partial<{
  opId: string;
  version: number;
  score: number | null;
  body: string | null;
  release: string;
}>;
const put = (path: string, body: Body, client = ana) =>
  client.request('PUT', `/api/reviews/${path}`, { opId: randomUUID(), version: 0, ...body });
const remove = (path: string, version: number, extra = '') =>
  ana.request('DELETE', `/api/reviews/${path}?opId=${randomUUID()}&version=${version}${extra}`);
/** Saves and expects it to work. */
const save = async (path: string, body: Body, client = ana) => {
  const response = await put(path, body, client);
  expect(response.statusCode, response.body).toBe(200);
  return savedReviewSchema.parse(response.json());
};
const rate = (n: number, score: number | null, version = 0, body: string | null = null) =>
  save(`recording/${song(n)}`, { score, version, body, release: ALBUM });
const release = async (releaseId: string, client = ana) =>
  ownReleaseSchema.parse((await client.get(`/api/reviews/release/${releaseId}`)).json());
const rowOf = async (reviewId: string) =>
  (await db.select().from(t.review).where(eq(t.review.id, reviewId)))[0]!;

beforeAll(async () => {
  fake = await createFakeSpotify();
  app = await buildApp(
    testEnv({
      CATALOG_ENABLED: 'true',
      SPOTIFY_CLIENT_ID: 'id',
      SPOTIFY_CLIENT_SECRET: 'secret',
      SPOTIFY_API_URL: `${fake.url}/v1`,
      SPOTIFY_ACCOUNTS_URL: fake.url,
    }),
  );
  await clearAccounts(pool);
  await seedUser(db, 'ana');
  await seedUser(db, 'beto', { isPublic: true });
  await ana.signIn('ana');
  await beto.signIn('beto');
});
beforeEach(async () => {
  fake.state.failure = () => undefined;
  await redis.flushdb();
  await clearCatalog(pool);
});
afterAll(async () => {
  await clearCatalog(pool);
  await clearAccounts(pool);
  await app.close();
  await fake.close();
  redis.disconnect();
  await pool.end();
});

describe('the record to go on with', () => {
  const current = async (client = ana) => {
    const response = await client.get('/api/me/current');
    expect(response.statusCode, response.body).toBe(200);
    return currentReleaseSchema.parse(response.json()).releaseId;
  };
  const rateSingle = (score: number | null, version = 0) =>
    save(`recording/${song(1, 'mareasingle')}`, { score, version, release: SINGLE });
  const rateDeluxe = (n: number) =>
    save(`recording/${song(n, 'mareadeluxe')}`, { score: 5, release: id('mareadeluxe') });

  it('is none without scores, and never the one of another person', async () => {
    expect(await current()).toBeNull();
    await save(`artist/${id('vera')}`, { score: 9 });
    expect(await current()).toBeNull();
    await rate(1, 8);
    expect(await current()).toBe(ALBUM);
    expect(await current(beto)).toBeNull();
  });

  it('is the last one half rated, before the complete ones', async () => {
    await rate(2, 8);
    await rateDeluxe(20);
    expect(await current()).toBe(id('mareadeluxe'));
    await rate(3, 8);
    expect(await current()).toBe(ALBUM);
    await rateSingle(9);
    expect((await release(SINGLE)).rated).toBe(1);
    expect(await current()).toBe(ALBUM);
  });

  it('is the last rated one when all are complete, and goes away with its scores', async () => {
    await rateSingle(9);
    expect(await current()).toBe(SINGLE);
    await rateSingle(null, 1);
    expect(await current()).toBeNull();
  });
});

describe('songs and records', () => {
  it('rating a song in the album changes the single, opened before or not', async () => {
    await rate(1, 8);
    const before = await release(SINGLE);
    expect(before).toMatchObject({ id: null, score: 8, rated: 1, total: 1 });
    expect(before.songs[0]).toMatchObject({ score: 8, version: 1 });

    // From the single, which registers it: the album follows.
    await save(`recording/${before.songs[0]!.trackId}`, { score: 9, version: 1, release: SINGLE });
    expect(await release(ALBUM)).toMatchObject({ score: 9, rated: 1, total: 12 });
    // And the other way round, now that both are registered.
    await rate(1, 4.5, 2);
    expect(await release(SINGLE)).toMatchObject({ score: 4.5, rated: 1, total: 1 });
    expect((await release(SINGLE, beto)).score).toBeNull();
  });

  it('averages the rated songs with two decimals', async () => {
    await rate(1, 3.7);
    await rate(2, 9.8);
    const { release: saved } = await rate(3, 8);
    expect(saved).toMatchObject({ score: 7.17, rated: 3, total: 12 });
    expect((await rowOf(saved!.id!)).score).toBe(7.17);
  });

  it('is published while the record is complete', async () => {
    let saved;
    for (let n = 1; n <= 11; n++) saved = await rate(n, 7);
    const reviewId = saved!.release!.id!;
    expect((await rowOf(reviewId)).publishedAt).toBeNull();
    await rate(12, 7);
    expect((await rowOf(reviewId)).publishedAt).not.toBeNull();
    await rate(12, null, 1);
    expect((await rowOf(reviewId)).publishedAt).toBeNull();
    await rate(12, 6, 2);
    expect(await rowOf(reviewId)).toMatchObject({ tracksRated: 12 });
    expect((await rowOf(reviewId)).publishedAt).not.toBeNull();
    // The songs rated from a record do not go in the feed by themselves.
    const published = await db.select().from(t.review).where(isNotNull(t.review.publishedAt));
    expect(published.map((row) => row.id)).toEqual([reviewId]);
  });

  it('only creates the review of the record it is rated from', async () => {
    await rate(1, 8);
    await save(`recording/${song(2, 'mareadeluxe')}`, { score: 5, release: id('mareadeluxe') });
    expect((await release(id('mareadeluxe'))).id).not.toBeNull();
    expect((await release(SINGLE)).id).toBeNull();
    // The deluxe has both songs, and the album too.
    expect(await release(id('mareadeluxe'))).toMatchObject({ rated: 2, score: 6.5, total: 60 });
    expect(await release(ALBUM)).toMatchObject({ rated: 2, score: 6.5, total: 12 });
  });

  it('has a comment with or without scores, but no score of its own', async () => {
    const { release: saved } = await save(`release/${ALBUM}`, { body: '  Un disco enorme.  ' });
    expect(saved).toMatchObject({ body: 'Un disco enorme.', score: null, rated: 0 });
    expect((await put(`release/${ALBUM}`, { score: 9 })).json()).toMatchObject({
      error: 'score_is_average',
    });
  });

  it('refuses what is not a score, or a song that is not in the record', async () => {
    for (const score of [0.9, 10.1, 7.25]) {
      expect((await put(`recording/${song(1)}`, { score, release: ALBUM })).statusCode).toBe(400);
    }
    const other = await put(`recording/${song(1)}`, { score: 5, release: id('madera') });
    expect(other.statusCode).toBe(404);
    expect((await put(`recording/${song(1)}`, { score: 5 })).statusCode).toBe(404);
    expect((await put(`release/${id('nada')}`, { body: 'x' })).statusCode).toBe(404);
    expect(await db.select().from(t.review)).toEqual([]);
  });

  it('keeps nothing of Spotify but identifiers', async () => {
    await rate(1, 8);
    await save(`artist/${id('costa')}`, { score: 9 });
    for (const table of ['release_group', 'recording', 'artist', 'track', 'external_ref']) {
      const { rows } = await pool.query(`SELECT to_jsonb(x)::text AS row FROM ${table} x`);
      expect(rows.length).toBeGreaterThan(0);
      for (const { row } of rows) expect(row).not.toMatch(/Spotify \d|Marea|Costa|2022/);
    }
    // The details still come from Spotify.
    const details = (await ana.get(`/api/resources/release/${ALBUM}`)).json();
    expect(details).toMatchObject({ title: 'Marea Baja', kind: 'album', year: 2022 });
  });
});

describe('changes', () => {
  it('applies the same change once', async () => {
    const change = { opId: randomUUID(), score: 7, release: ALBUM };
    const first = await save(`recording/${song(1)}`, change);
    expect(await save(`recording/${song(1)}`, change)).toEqual(first);
    // Nor when something else happened in between.
    await rate(1, 3, 1);
    expect((await save(`recording/${song(1)}`, change)).release!.score).toBe(3);
  });

  it('does not accept a change of another person', async () => {
    const opId = randomUUID();
    await save(`recording/${song(1)}`, { opId, score: 7, release: ALBUM });
    const response = await put(`recording/${song(1)}`, { opId, score: 7, release: ALBUM }, beto);
    expect(response.statusCode).toBe(400);
  });

  it('answers with both when another device changed it first', async () => {
    await rate(1, 7, 0, 'Uno');
    const response = await put(`recording/${song(1)}`, { score: 2, body: 'Dos', release: ALBUM });
    expect(response.statusCode).toBe(409);
    expect(reviewConflictSchema.parse(response.json())).toMatchObject({
      current: { version: 1, score: 7, body: 'Uno' },
      sent: { score: 2, body: 'Dos' },
    });
    expect((await release(ALBUM)).score).toBe(7);
  });

  it('rates several songs at once without losing any', async () => {
    await Promise.all([1, 2, 3, 4, 5, 6].map((n) => rate(n, n)));
    expect(await release(ALBUM)).toMatchObject({ rated: 6, score: 3.5 });
    expect(await db.select().from(t.releaseGroup)).toHaveLength(1);
  });
});

describe('deleting', () => {
  it('a song: the average changes, and it can be rated again', async () => {
    await rate(1, 7, 0, 'Uno');
    await rate(2, 9);
    const response = await remove(`recording/${song(1)}`, 1, `&release=${ALBUM}`);
    const saved = savedReviewSchema.parse(response.json());
    expect(saved.release).toMatchObject({ score: 9, rated: 1 });
    expect(saved.release!.songs[0]).toMatchObject({ id: null, score: null, body: null });
    await rate(1, 5, saved.version);
    expect(await release(ALBUM)).toMatchObject({ score: 7, rated: 2 });
  });

  it('a song: a record that was not opened knows the version to start from', async () => {
    await rate(1, 7);
    await remove(`recording/${song(1)}`, 1);
    const [first] = (await release(SINGLE)).songs;
    expect(first).toMatchObject({ id: null, version: 2, score: null });
  });

  it('a record: keeps the scores of its songs unless asked', async () => {
    await rate(1, 7, 0, 'Uno');
    await rate(2, 9);
    let version = (await release(ALBUM)).version;
    ({ version } = await save(`release/${ALBUM}`, { version, body: 'Texto' }));
    let response = await remove(`release/${ALBUM}`, version);
    const kept = savedReviewSchema.parse(response.json()).release!;
    expect(kept).toMatchObject({ score: 8, rated: 2, body: null });
    expect(kept.id).not.toBeNull();

    response = await remove(`release/${ALBUM}`, kept.version, '&scores=true');
    const gone = savedReviewSchema.parse(response.json()).release!;
    expect(gone).toMatchObject({ id: null, score: null, rated: 0 });
    // What was written about a song is another thing.
    expect(gone.songs[0]).toMatchObject({ score: null, body: 'Uno' });
    expect(gone.songs[1]!.id).toBeNull();
    expect(await release(SINGLE)).toMatchObject({ score: null, rated: 0 });
  });
});

describe('artist', () => {
  it('has its own score, apart from the average of its songs', async () => {
    const path = `/api/reviews/artist/${id('costa')}`;
    expect(ownArtistSchema.parse((await ana.get(path)).json())).toMatchObject({ version: 0 });
    await rate(1, 6);
    await rate(2, 7);
    const { artist } = await save(`artist/${id('costa')}`, { score: 9.5, body: 'Enormes' });
    expect(artist).toMatchObject({ score: 9.5, songs: { average: 6.5, count: 2 } });
    expect((await rowOf(artist!.id!)).publishedAt).not.toBeNull();
    expect((await put(`artist/${id('nadie')}`, { score: 5 })).statusCode).toBe(404);
  });
});

describe('page of a review', () => {
  const page = (reviewId: string, client = ana) => client.get(`/api/reviews/${reviewId}`);

  it('has everything of a song and of a record', async () => {
    const saved = await rate(2, 8, 0, 'Temazo');
    const ofSong = reviewPageSchema.parse((await page(saved.release!.songs[1]!.id!)).json());
    expect(ofSong).toMatchObject({
      kind: 'recording',
      score: 8,
      body: 'Temazo',
      tracks: null,
      isMine: true,
      author: { username: 'ana' },
      resource: {
        id: song(2),
        title: 'Texto de Spotify 2',
        artists: ['Costa Fantasma'],
        release: { id: ALBUM, title: 'Marea Baja', kind: 'album' },
        year: 2022,
        fromSpotify: true,
      },
    });
    const ofRelease = reviewPageSchema.parse((await page(saved.release!.id!)).json());
    expect(ofRelease).toMatchObject({ kind: 'release', tracks: { rated: 1, total: 12 } });
    expect(ofSong.songs).toBeNull();
    expect(ofRelease.songs).toHaveLength(12);
    expect(ofRelease.songs!.slice(0, 2)).toEqual([
      { disc: 1, position: 1, id: null, title: 'Texto de Spotify 1', score: null, body: null },
      {
        disc: 1,
        position: 2,
        id: ofSong.id,
        title: 'Texto de Spotify 2',
        score: 8,
        body: 'Temazo',
      },
    ]);
  });

  it('has the scores of its author, not of who reads it', async () => {
    await rate(1, 9);
    const saved = await save(
      `recording/${song(1)}`,
      { score: 3, body: 'Meh', release: ALBUM },
      beto,
    );
    const response = await page(saved.release!.id!);
    const { songs } = reviewPageSchema.parse(response.json());
    expect(songs![0]).toMatchObject({ score: 3, body: 'Meh' });
  });

  it('is only for who can see the person', async () => {
    const mine = (await rate(1, 8)).release!.songs[0]!.id!;
    expect((await page(mine, beto)).statusCode).toBe(404);
    const saved = await save(`recording/${song(1)}`, { score: 3, release: ALBUM }, beto);
    const response = await page(saved.release!.songs[0]!.id!);
    expect(reviewPageSchema.parse(response.json())).toMatchObject({ isMine: false, score: 3 });
    await remove(`recording/${song(1)}`, 1);
    expect((await page(mine)).statusCode).toBe(404);
    expect((await page(randomUUID())).statusCode).toBe(404);
  });

  it('is still there with Spotify down', async () => {
    await seedRelease(db, { spotifyId: id('arena'), year: 1999 });
    const saved = await rate(1, 8);
    await redis.flushdb();
    fake.state.failure = () => ({ status: 503 });
    const unknown = reviewPageSchema.parse((await page(saved.release!.id!)).json());
    expect(unknown.resource).toMatchObject({ title: null, cover: null, fromSpotify: false });
    expect(unknown.songs![0]).toMatchObject({ title: null, score: 8 });

    const { release: own } = await save(`release/${id('arena')}`, { body: 'Fina' });
    const known = reviewPageSchema.parse((await page(own!.id!)).json());
    expect(known.resource).toMatchObject({ title: 'Título propio', year: 1999 });
    expect((await put(`release/${id('madera')}`, { body: 'x' })).statusCode).toBe(503);
  });
});
