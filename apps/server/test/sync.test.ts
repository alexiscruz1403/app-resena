import { randomUUID } from 'node:crypto';
import {
  bundleSchema,
  offlineSchema,
  ownReleaseSchema,
  type SyncChange,
  syncResponseSchema,
} from '@vinlist/shared';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeMusicBrainz } from '../../../e2e/fakes/musicbrainz.js';
import { createFakeSpotify, id } from '../../../e2e/fakes/spotify.js';
import { buildApp } from '../src/app.js';
import { createDb } from '../src/db/client.js';
import * as t from '../src/db/schema.js';
import { Enricher } from '../src/jobs/enrich.js';
import { MusicBrainz } from '../src/jobs/musicbrainz.js';
import { Cache } from '../src/lib/cache.js';
import { clearAccounts, Client, seedUser } from './accounts-data.js';
import { clearCatalog } from './catalog-data.js';
import { databaseUrl, redisUrl, testEnv } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
const redis = new Redis(redisUrl);
const log = { info: vi.fn(), debug: vi.fn() };
let spotify: Awaited<ReturnType<typeof createFakeSpotify>>;
let musicBrainz: Awaited<ReturnType<typeof createFakeMusicBrainz>>;
let app: Awaited<ReturnType<typeof buildApp>>;
const ana = new Client(() => app);
const beto = new Client(() => app);

const ALBUM = id('marea');
const SINGLE = id('mareasingle');
const UNKNOWN = id('arena');
/** Words and addresses that only the fake Spotify has. */
const FROM_SPOTIFY = /Texto de Spotify|Marea Baja|Costa Fantasma|Vera Molina|scdn|spotify\.com/;

/** What the worker does after someone opens a record. */
async function enrich(release: string, tracks: number): Promise<void> {
  const enricher = new Enricher({
    db,
    cache: new Cache(redis, log),
    log,
    mb: new MusicBrainz({
      url: `${musicBrainz.url}/ws/2`,
      userAgent: 'test',
      log,
      intervalMs: 0,
    }),
  });
  const name = release.replace(/0+$/, '');
  await enricher.enrich({
    kind: 'release',
    id: release,
    upc: null,
    artists: [id('costa')],
    tracks: Array.from({ length: tracks }, (_, i) => ({
      id: id(`${name}x${i + 1}x`),
      disc: 1,
      position: i + 1,
      isrc: null,
    })),
  });
}

const sync = async (changes: SyncChange[], saved: string[] = [], client = ana, account = 'ana') => {
  const response = await client.post('/api/sync', { account, changes, saved });
  expect(response.statusCode, response.body).toBe(200);
  return syncResponseSchema.parse(response.json());
};
type Save = Extract<SyncChange, { type: 'save' }>;
let songs: string[];
const rate = (n: number, score: number, extra: Partial<Save> = {}): Save => ({
  type: 'save',
  kind: 'recording',
  id: songs[n - 1]!,
  opId: randomUUID(),
  version: 0,
  score,
  release: ALBUM,
  ...extra,
});
const bundle = async (release = ALBUM, client = ana) => {
  const response = await client.get(`/api/resources/release/${release}/bundle`);
  expect(response.statusCode, response.body).toBe(200);
  return bundleSchema.parse(response.json());
};
const offline = async (client = ana) => {
  const response = await client.get('/api/me/offline');
  expect(response.statusCode, response.body).toBe(200);
  expect(response.body).not.toMatch(FROM_SPOTIFY);
  return offlineSchema.parse(response.json());
};
const act = async (client: Client, method: 'PUT' | 'DELETE', url: string) =>
  expect((await client.request(method, `/api${url}`)).statusCode, url).toBeLessThan(300);

beforeAll(async () => {
  [spotify, musicBrainz] = await Promise.all([createFakeSpotify(), createFakeMusicBrainz()]);
  app = await buildApp(
    testEnv({
      CATALOG_ENABLED: 'true',
      SPOTIFY_CLIENT_ID: 'id',
      SPOTIFY_CLIENT_SECRET: 'secret',
      SPOTIFY_API_URL: `${spotify.url}/v1`,
      SPOTIFY_ACCOUNTS_URL: spotify.url,
      COVERART_URL: musicBrainz.url,
    }),
  );
  await clearAccounts(pool);
  await seedUser(db, 'ana');
  await seedUser(db, 'beto', { isPublic: true });
  await ana.signIn('ana');
  await beto.signIn('beto');
});
beforeEach(async () => {
  spotify.state.failure = () => undefined;
  Object.assign(musicBrainz.state, { coverAt: '/cover.png', coverType: 'image/png' });
  await redis.flushdb();
  await clearCatalog(pool);
  await pool.query('TRUNCATE user_follow, user_block, search_history');
  await db.update(t.appUser).set({ isPublic: true }).where(eq(t.appUser.username, 'beto'));
  await enrich(ALBUM, 12);
  await enrich(SINGLE, 1);
  const own = ownReleaseSchema.parse((await ana.get(`/api/reviews/release/${ALBUM}`)).json());
  songs = own.songs.map((song) => song.trackId);
});
afterAll(async () => {
  await clearCatalog(pool);
  await clearAccounts(pool);
  await app.close();
  await Promise.all([spotify.close(), musicBrainz.close()]);
  redis.disconnect();
  await pool.end();
});

describe('record for a device', () => {
  it('has everything of its page, and nothing of Spotify', async () => {
    await sync([rate(1, 8, { body: 'Abre bien' })]);
    const response = await ana.get(`/api/resources/release/${ALBUM}/bundle`);
    expect(response.body).not.toMatch(FROM_SPOTIFY);
    const { release, own, ids, cover } = bundleSchema.parse(response.json());
    expect(release).toMatchObject({
      id: ALBUM,
      title: 'Marea Propia',
      artists: [{ name: 'Costa Propia' }],
      year: 2022,
      genres: ['indie rock'],
      cover: null,
      player: null,
    });
    expect(release.tracks.map((track) => track.title)).toContain('Canción 12');
    expect(own).toMatchObject({ score: 8, rated: 1, total: 12 });
    expect(own.songs[0]).toMatchObject({ body: 'Abre bien', alsoIn: ['Marea Sola'] });
    expect({ ids, cover }).toEqual({ ids: [ALBUM], cover: true });
  });

  it('is not there when MusicBrainz does not know it', async () => {
    const response = await ana.get(`/api/resources/release/${UNKNOWN}/bundle`);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: 'not_savable' });
    const savable = async (release: string) =>
      (await ana.get(`/api/resources/release/${release}`)).json().savable;
    expect([await savable(ALBUM), await savable(UNKNOWN)]).toEqual([true, false]);
  });

  it('brings the cover, only from Cover Art Archive and only if it is an image', async () => {
    const cover = () => ana.get(`/api/resources/release/${ALBUM}/cover`);
    const response = await cover();
    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toBe('image/png');
    expect(response.rawPayload).toEqual(musicBrainz.state.cover);

    const requests = spotify.state.requests.length;
    musicBrainz.state.coverAt = `${spotify.url}/v1/private`;
    expect((await cover()).statusCode).toBe(503);
    expect(spotify.state.requests).toHaveLength(requests);
    Object.assign(musicBrainz.state, { coverAt: '/cover.png', coverType: 'text/html' });
    expect((await cover()).statusCode).toBe(503);
    expect((await ana.get(`/api/resources/release/${UNKNOWN}/cover`)).statusCode).toBe(404);
  });
});

describe('changes of a device', () => {
  it('applies them in order and returns the records it keeps', async () => {
    const remove = randomUUID();
    const { results, saved } = await sync(
      [
        rate(1, 8),
        rate(2, 6),
        rate(1, 10, { version: 1 }),
        {
          type: 'remove',
          kind: 'recording',
          id: songs[1]!,
          opId: remove,
          version: 1,
          release: ALBUM,
          scores: false,
        },
      ],
      [ALBUM, UNKNOWN],
    );
    expect(results.map((result) => result.status)).toEqual(Array(4).fill('applied'));
    expect(results[2]).toMatchObject({ version: 2, release: { score: 8, rated: 2 } });
    expect(saved.map((record) => record.id)).toEqual([ALBUM]);
    expect(saved[0]!.bundle.own).toMatchObject({ score: 10, rated: 1 });
  });

  it('applies one that arrives again only once', async () => {
    const change = rate(1, 8);
    const [first] = (await sync([change])).results;
    await sync([rate(1, 3, { version: 1 })]);
    const [again] = (await sync([change])).results;
    // The version this change left: what follows it in the queue is a conflict, not an overwrite.
    expect([first, again]).toMatchObject([
      { status: 'applied', version: 1 },
      { status: 'applied', version: 1, release: { score: 3 } },
    ]);
    const next = await sync([rate(1, 5, { version: 1 })]);
    expect(next.results[0]!.status).toBe('conflict');
  });

  it('explains a conflict, with how each version leaves each record', async () => {
    await sync([rate(1, 8, { body: 'En casa' }), rate(2, 6)]);
    const { results } = await sync([rate(1, 4, { body: 'En el tren' }), rate(3, 9)]);
    expect(results[0]).toMatchObject({
      status: 'conflict',
      current: { version: 1, score: 8, body: 'En casa' },
      sent: { score: 4, body: 'En el tren' },
      changedAt: expect.any(String),
      releases: [
        { title: 'Marea Propia', current: 7, sent: 5 },
        { title: 'Marea Sola', current: 8, sent: 4 },
      ],
    });
    expect(results[1]).toMatchObject({ status: 'applied', release: { score: 7.67 } });
  });

  it('a problem in one does not stop the others', async () => {
    spotify.state.failure = () => ({ status: 503 });
    const { results } = await sync([
      { ...rate(1, 8), kind: 'release', id: ALBUM },
      { ...rate(1, 8), id: id('nada'), release: ALBUM },
      { ...rate(1, 8), id: id('arenax1x'), release: UNKNOWN },
      rate(1, 8),
    ]);
    expect(results).toMatchObject([
      { status: 'rejected', error: 'score_is_average' },
      { status: 'rejected', error: 'not_found' },
      { status: 'retry' },
      { status: 'applied' },
    ]);
  });

  it('refuses the ones of another account', async () => {
    const response = await beto.post('/api/sync', {
      account: 'ana',
      changes: [rate(1, 8)],
      saved: [],
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: 'other_account' });
    expect(await db.select().from(t.review)).toEqual([]);
  });
});

describe('copies for a device', () => {
  /** beto rates the single, which is then in the feed of whoever follows them. */
  async function publish(): Promise<void> {
    await sync([rate(1, 9, { release: SINGLE })], [], beto, 'beto');
    const [{ version }] = (await db.select().from(t.review).where(eq(t.review.score, 9)))
      .filter((row) => row.releaseGroupId)
      .map((row) => ({ version: row.version })) as [{ version: number }];
    const body = 'Corta y al hueso';
    const change = { type: 'save', kind: 'release', id: SINGLE, opId: randomUUID() } as const;
    const { results } = await sync([{ ...change, version, body }], [], beto, 'beto');
    expect(results[0]!.status).toBe('applied');
  }

  it('has the feed, the followed profiles and the searches', async () => {
    expect(await offline()).toMatchObject({
      rated: false,
      feed: { reviews: [] },
      pages: [],
      current: { releaseId: null },
    });
    await publish();
    await act(ana, 'PUT', '/following/beto');
    await ana.post('/api/searches', { q: 'marea' });
    await sync([rate(2, 7)]);
    const copy = await offline();
    expect(copy).toMatchObject({
      rated: true,
      feed: { reviews: [{ resource: { title: 'Marea Sola', fromSpotify: false }, score: 9 }] },
      searches: [{ q: 'marea' }],
      current: { releaseId: ALBUM },
    });
    expect(copy.profiles.map(({ profile }) => profile.username)).toEqual(['ana', 'beto']);
    expect(copy.profiles[1]).toMatchObject({
      profile: { access: 'full', best: [{ title: 'Marea Sola', cover: null }] },
      reviews: { reviews: [{ body: 'Corta y al hueso' }] },
    });
    // Once, although it is in the feed and in the profile.
    expect(copy.pages).toMatchObject([{ songs: [{ title: 'Canción 1', score: 9 }], comments: [] }]);
  });

  it('no longer has what the person cannot see', async () => {
    await publish();
    const visible = async () => {
      const copy = await offline();
      return {
        feed: copy.feed.reviews.length,
        profiles: copy.profiles.length,
        pages: copy.pages.length,
        record: (await bundle(SINGLE)).pages.length,
      };
    };
    const nothing = { feed: 0, profiles: 1, pages: 0, record: 0 };
    await act(ana, 'PUT', '/following/beto');
    expect(await visible()).toEqual({ feed: 1, profiles: 2, pages: 1, record: 1 });

    await act(beto, 'PUT', '/blocks/ana');
    expect(await visible()).toEqual(nothing);
    await act(beto, 'DELETE', '/blocks/ana');
    // Without the block, the profile is public but nobody follows it.
    expect(await visible()).toEqual({ ...nothing, record: 1 });

    await act(ana, 'PUT', '/following/beto');
    await db.update(t.appUser).set({ isPublic: false }).where(eq(t.appUser.username, 'beto'));
    await act(ana, 'DELETE', '/following/beto');
    expect(await visible()).toEqual(nothing);
  });
});
