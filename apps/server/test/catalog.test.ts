import {
  artistSchema,
  searchResponseSchema,
  discographySchema,
  releaseSchema,
} from '@vynlist/shared';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSpotify, id } from '../../../e2e/fakes/spotify.js';
import { buildApp } from '../src/app.js';
import { createDb } from '../src/db/client.js';
import { ENRICH_QUEUE } from '../src/jobs/queue.js';
import { clearAccounts, Client, seedUser } from './accounts-data.js';
import { clearCatalog, seedRelease } from './catalog-data.js';
import { databaseUrl, downRedisUrl, redisUrl, testEnv } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
const redis = new Redis(redisUrl);
let fake: Awaited<ReturnType<typeof createFakeSpotify>>;
let app: Awaited<ReturnType<typeof buildApp>>;

const start = async (extra: Record<string, string> = {}) => {
  app = await buildApp(
    testEnv({
      CATALOG_ENABLED: 'true',
      SPOTIFY_CLIENT_ID: 'id',
      SPOTIFY_CLIENT_SECRET: 'secret',
      SPOTIFY_API_URL: `${fake.url}/v1`,
      SPOTIFY_ACCOUNTS_URL: fake.url,
      ...extra,
    }),
  );
  if (!extra['REDIS_URL']) {
    await vi.waitFor(() => expect(app.redis.status).toBe('ready'), 5_000);
  }
  await client.signIn('ana');
};
const breakSpotify = () => (fake.state.failure = () => ({ status: 503 }));
const jobs = async () =>
  (await pool.query('SELECT data FROM pgboss.job WHERE name = $1', [ENRICH_QUEUE])).rows.map(
    (row) => row.data,
  );

const client = new Client(() => app);

beforeAll(async () => {
  await clearAccounts(pool);
  await seedUser(db, 'ana');
});
beforeEach(async () => {
  fake = await createFakeSpotify();
  await redis.flushdb();
  await clearCatalog(pool);
});
afterEach(async () => {
  await app.close();
  await fake.close();
});
afterAll(async () => {
  await clearAccounts(pool);
  await clearCatalog(pool);
  redis.disconnect();
  await pool.end();
});

describe('record', () => {
  it('comes from Redis the second time, without asking Spotify', async () => {
    await start();
    const first = await client.get(`/api/resources/release/${id('marea')}`);
    expect(first.statusCode).toBe(200);
    expect(first.headers['x-cache']).toBe('MISS');
    const requests = fake.state.requests.length;

    const second = await client.get(`/api/resources/release/${id('marea')}`);
    expect(second.headers['x-cache']).toBe('HIT');
    expect(fake.state.requests).toHaveLength(requests);
    expect(second.json()).toEqual(first.json());

    const release = releaseSchema.parse(second.json());
    expect(release).toMatchObject({ spotify: 'ok', title: 'Marea Baja', genres: [] });
    expect(release.tracks).toHaveLength(12);
    expect(release.player?.embedUrl).toContain('/embed/album/');
    // Everything from Spotify has an end.
    for (const key of await redis.keys('spotify:*')) {
      expect(await redis.ttl(key)).toBeGreaterThan(0);
    }
  });

  it('shares one request between two people that open it at once', async () => {
    await start();
    await Promise.all([1, 2, 3].map(() => client.get(`/api/resources/release/${id('marea')}`)));
    const albums = fake.state.requests.filter((p) => p.startsWith('/v1/albums'));
    expect(albums).toHaveLength(1);
  });

  it('queues one job, and no text from Spotify reaches PostgreSQL', async () => {
    await start();
    await client.get(`/api/resources/release/${id('marea')}`);
    await client.get(`/api/resources/release/${id('marea')}`);
    const data = await jobs();
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ kind: 'release', id: id('marea'), upc: '0123456789012' });
    expect(data[0].tracks[0].isrc).toBe('XXMAREA00001');
    expect(JSON.stringify(data)).not.toMatch(/Marea Baja|Costa Fantasma|Texto de Spotify/);
    expect((await pool.query('SELECT 1 FROM release_group')).rows).toEqual([]);
  });

  it('shows the kind, the original year and the genre as soon as they are known', async () => {
    await start();
    await client.get(`/api/resources/release/${id('marea')}`);
    await seedRelease(db, { spotifyId: id('marea'), kind: 'ep', year: 1999, genres: ['rock'] });
    const response = await client.get(`/api/resources/release/${id('marea')}`);
    expect(response.headers['x-cache']).toBe('HIT');
    expect(response.json()).toMatchObject({ kind: 'ep', year: 1999, genres: ['rock'] });
  });

  it('answers 404 for one that does not exist, and 400 for a wrong id', async () => {
    await start();
    expect((await client.get(`/api/resources/release/${id('nada')}`)).statusCode).toBe(404);
    expect((await client.get('/api/resources/release/nada')).statusCode).toBe(400);
  });
});

describe('without Redis', () => {
  it('works, asking Spotify every time', async () => {
    await start({ REDIS_URL: downRedisUrl });
    for (let i = 0; i < 2; i++) {
      const response = await client.get(`/api/resources/release/${id('marea')}`);
      expect(response.statusCode).toBe(200);
      expect(response.headers['x-cache']).toBe('MISS');
    }
  });
});

describe('with Spotify down', () => {
  it('shows our own data and says so', async () => {
    await start();
    breakSpotify();
    await seedRelease(db, { spotifyId: id('marea'), genres: ['rock'] });
    const release = releaseSchema.parse(
      (await client.get(`/api/resources/release/${id('marea')}`)).json(),
    );
    expect(release).toMatchObject({
      spotify: 'down',
      title: 'Título propio',
      cover: null,
      genres: ['rock'],
      artists: [{ id: id('costa'), name: 'Artista propio' }],
      tracks: [{ position: 1, title: 'Canción propia' }],
    });

    const artist = artistSchema.parse(
      (await client.get(`/api/resources/artist/${id('costa')}`)).json(),
    );
    expect(artist).toMatchObject({ spotify: 'down', name: 'Artista propio', image: null });

    const releases = discographySchema.parse(
      (await client.get(`/api/artists/${id('costa')}/releases`)).json(),
    );
    expect(releases).toMatchObject({ spotify: 'down', partial: true, total: 1 });
  });

  it.each([
    ['q=propio', 1, 1],
    ['q=título', 1, 0],
    ['q=propio&kind=artists', 0, 1],
    ['q=propio&kind=singles', 0, 0],
    ['q=título&artist=propio', 1, 0],
    ['q=título&artist=otro', 0, 0],
    // Not a wildcard.
    ['q=%25', 0, 0],
  ])('searches our own data: %s', async (query, releases, artists) => {
    await start();
    breakSpotify();
    await seedRelease(db, { spotifyId: id('marea') });
    const response = await client.get(`/api/search?${encodeURI(query).replace('%2525', '%25')}`);
    const search = searchResponseSchema.parse(response.json());
    expect(search.spotify).toBe('down');
    expect([search.releases.length, search.artists.length]).toEqual([releases, artists]);
  });

  it('answers 503 when there is nothing to show, and recovers', async () => {
    await start();
    breakSpotify();
    const failed = await client.get(`/api/resources/release/${id('marea')}`);
    expect(failed.statusCode).toBe(503);
    expect(failed.json()).toMatchObject({ error: 'provider_down' });
    fake.state.failure = () => undefined;
    expect((await client.get(`/api/resources/release/${id('marea')}`)).statusCode).toBe(200);
  });
});

describe('search and discography', () => {
  it('keeps a search in Redis', async () => {
    await start();
    const first = await client.get('/api/search?q=Marea%20');
    expect(searchResponseSchema.parse(first.json()).releases).toHaveLength(3);
    const second = await client.get('/api/search?q=marea');
    expect(second.headers['x-cache']).toBe('HIT');
    expect((await client.get('/api/search?q=%20')).statusCode).toBe(400);
  });

  it('counts every kind from the first page, with the corrections of MusicBrainz', async () => {
    await start();
    await redis.set(
      `mb:2:releases:${id('costa')}`,
      JSON.stringify([{ title: 'Arena Fina', kind: 'ep', year: 2024 }]),
    );
    const path = `/api/artists/${id('costa')}/releases`;
    const first = discographySchema.parse((await client.get(path)).json());
    expect(first.counts).toEqual({ all: 25, album: 3, ep: 1, single: 21, other: 0 });
    expect(first).toMatchObject({ pages: 3, partial: false });
    expect(first.releases[0]?.title).toBe('Arena Fina');
    const ep = await client.get(`${path}?kind=ep`);
    expect(ep.headers['x-cache']).toBe('HIT');
    expect(ep.json()).toMatchObject({ total: 1, page: 1 });
  });

  it('says when a part is missing', async () => {
    await start();
    const albums = () => fake.state.requests.filter((p) => p.includes('/albums')).length;
    fake.state.failure = (path) =>
      path.endsWith('/albums') && albums() > 1 ? { status: 429 } : undefined;
    const response = await client.get(`/api/artists/${id('costa')}/releases`);
    expect(response.json()).toMatchObject({ spotify: 'ok', partial: true });
    expect(await redis.ttl(`spotify:3:releases:${id('costa')}`)).toBeLessThanOrEqual(300);
  });
});

it('is closed unless it is turned on', async () => {
  await start({ CATALOG_ENABLED: 'false' });
  for (const path of [
    '/api/search?q=marea',
    `/api/resources/release/${id('marea')}`,
    `/api/resources/artist/${id('costa')}`,
    `/api/artists/${id('costa')}/releases`,
  ]) {
    expect((await client.get(path)).statusCode).toBe(404);
  }
  expect((await client.get('/api/health')).json()).toMatchObject({ catalog: false });
  expect(fake.state.requests).toEqual([]);
});
