import { randomUUID } from 'node:crypto';
import {
  offlineSchema,
  type Recommendations,
  recommendationsSchema,
  savedReviewSchema,
} from '@vinlist/shared';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeListenBrainz } from '../../../e2e/fakes/listenbrainz.js';
import { createFakeMusicBrainz } from '../../../e2e/fakes/musicbrainz.js';
import { createFakeSpotify, id } from '../../../e2e/fakes/spotify.js';
import { buildApp } from '../src/app.js';
import { createDb } from '../src/db/client.js';
import * as t from '../src/db/schema.js';
import { Enricher } from '../src/jobs/enrich.js';
import { ListenBrainz } from '../src/jobs/listenbrainz.js';
import { MusicBrainz } from '../src/jobs/musicbrainz.js';
import { RECOMMEND_QUEUE } from '../src/jobs/queue.js';
import { Recommender } from '../src/jobs/recommend.js';
import { Cache } from '../src/lib/cache.js';
import { OwnCatalog } from '../src/modules/catalog/own-catalog.js';
import { Spotify } from '../src/modules/catalog/providers/spotify.js';
import { Catalog } from '../src/modules/catalog/service.js';
import { Reviews } from '../src/modules/reviews/service.js';
import { clearAccounts, Client, seedUser } from './accounts-data.js';
import { clearCatalog } from './catalog-data.js';
import { databaseUrl, redisUrl, testEnv } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
const redis = new Redis(redisUrl);
const log = { info: vi.fn(), debug: vi.fn(), warn: vi.fn() };
let spotify: Awaited<ReturnType<typeof createFakeSpotify>>;
let musicBrainz: Awaited<ReturnType<typeof createFakeMusicBrainz>>;
let listenBrainz: Awaited<ReturnType<typeof createFakeListenBrainz>>;
let app: Awaited<ReturnType<typeof buildApp>>;
const ana = new Client(() => app);
const beto = new Client(() => app);
let anaId: string;

const mb = () =>
  new MusicBrainz({
    url: `${musicBrainz.url}/ws/2`,
    userAgent: 'test',
    log,
    intervalMs: 0,
    waitsMs: [],
  });

/** What the worker does with a job. */
async function calculate(userId = anaId): Promise<void> {
  const cache = new Cache(redis, log);
  const catalog = new Catalog({
    provider: new Spotify({
      apiUrl: `${spotify.url}/v1`,
      accountsUrl: spotify.url,
      clientId: 'id',
      clientSecret: 'secret',
      log: app.log,
    }),
    own: new OwnCatalog(db),
    cache,
    queue: { enrich: () => Promise.resolve() },
    log,
  });
  await new Recommender({
    db,
    mb: mb(),
    listenBrainz: new ListenBrainz({
      url: `${listenBrainz.url}/1`,
      labsUrl: listenBrainz.url,
      userAgent: 'test',
      cache,
      log,
      intervalMs: 0,
    }),
    catalog,
    reviews: new Reviews(db, catalog),
    cache,
    log,
  }).recommend(userId);
}

const songOf = (album: string, n: number) => id(`${album}x${n}x`);
async function rate(kind: string, target: string, score: number, release?: string, client = ana) {
  const response = await client.request('PUT', `/api/reviews/${kind}/${target}`, {
    opId: randomUUID(),
    version: 0,
    score,
    ...(release && { release }),
  });
  expect(response.statusCode, response.body).toBe(200);
  return savedReviewSchema.parse(response.json());
}
const rateSongs = async (album: string, count: number, score = 8, client = ana) => {
  for (let n = 1; n <= count; n++) {
    await rate('recording', songOf(album, n), score, id(album), client);
  }
};
const enrich = (album: string, tracks: number, artist: string) =>
  new Enricher({ db, mb: mb(), cache: new Cache(redis, log), log }).enrich({
    kind: 'release',
    id: id(album),
    upc: null,
    artists: [id(artist)],
    tracks: Array.from({ length: tracks }, (_, i) => ({
      id: songOf(album, i + 1),
      disc: 1,
      position: i + 1,
      isrc: null,
    })),
  });

const read = async (client = ana) => {
  const response = await client.get('/api/recommendations');
  expect(response.statusCode, response.body).toBe(200);
  return recommendationsSchema.parse(response.json());
};
type Ready = Extract<Recommendations, { status: 'ready' }>;
const items = async (client = ana) => {
  const answer = await read(client);
  expect(answer.status).toBe('ready');
  return (answer as Ready).items;
};
const stored = async (userId = anaId) =>
  (await db.select().from(t.recommendation).where(eq(t.recommendation.userId, userId)))[0];
const jobs = async () => {
  const { rows } = await pool.query(
    `SELECT data, singleton_key, start_after > now() + interval '20 seconds' AS later
     FROM pgboss.job WHERE name = $1`,
    [RECOMMEND_QUEUE],
  );
  return rows;
};

beforeAll(async () => {
  [spotify, musicBrainz, listenBrainz] = await Promise.all([
    createFakeSpotify(),
    createFakeMusicBrainz(),
    createFakeListenBrainz(),
  ]);
  app = await buildApp(
    testEnv({
      CATALOG_ENABLED: 'true',
      SPOTIFY_CLIENT_ID: 'id',
      SPOTIFY_CLIENT_SECRET: 'secret',
      SPOTIFY_API_URL: `${spotify.url}/v1`,
      SPOTIFY_ACCOUNTS_URL: spotify.url,
    }),
  );
  await clearAccounts(pool);
  anaId = await seedUser(db, 'ana');
  await seedUser(db, 'beto');
  await ana.signIn('ana');
  await beto.signIn('beto');
});
beforeEach(async () => {
  spotify.state.failure = () => undefined;
  musicBrainz.state.down = false;
  listenBrainz.state.down = [];
  await redis.flushdb();
  await clearCatalog(pool);
  await db.delete(t.recommendation);
});
afterAll(async () => {
  await clearCatalog(pool);
  await clearAccounts(pool);
  await app.close();
  await Promise.all([spotify.close(), musicBrainz.close(), listenBrainz.close()]);
  redis.disconnect();
  await pool.end();
});

describe('before there are five scores', () => {
  it('counts songs and artists, and not the average of the record', async () => {
    expect(await read()).toEqual({ status: 'locked', rated: 0, group: [] });
    await rateSongs('norte', 3);
    await rate('artist', id('costa'), 9);
    expect(await read()).toMatchObject({ status: 'locked', rated: 4 });
    await rate('artist', id('vera'), 9);
    expect(await read()).toMatchObject({ status: 'preparing', rated: 5 });
  });

  it('shows the best of the group without saying whose it is', async () => {
    await rateSongs('norte', 6, 9, beto);
    await rateSongs('madera', 10, 7, beto);
    // It is not complete, so it has no average.
    await rateSongs('marea', 3, 10, beto);
    await enrich('norte', 6, 'nomada');
    const { group } = (await read()) as Extract<Recommendations, { status: 'locked' }>;
    expect(group).toMatchObject([
      { id: id('norte'), title: 'Norte', artists: ['Nómada Sur'], score: 9, count: 1 },
      // MusicBrainz does not know this one yet.
      { id: id('madera'), title: 'Madera', artists: ['Vera Molina'], score: 7, count: 1 },
    ]);
    expect(group[0]!.cover).toContain('scdn.co');
    expect(JSON.stringify(group)).not.toContain('beto');

    await rateSongs('norte', 1);
    expect(await read()).toMatchObject({ group: [{ id: id('madera') }] });
  });
});

describe('list', () => {
  it('has ten or more, each with its reason, and nothing that has a score', async () => {
    await rateSongs('norte', 5);
    await calculate();
    const list = await items();
    expect(list.length).toBeGreaterThanOrEqual(10);
    const records = list.filter((item) => item.kind === 'release');
    // Not `Norte`, rated in part, nor the live one, nor the single called the same.
    expect(records.map((item) => item.id).sort()).toEqual([id('este'), id('oeste')]);
    expect(records[0]).toMatchObject({
      artists: ['Nómada Sur'],
      reason: { type: 'more_from', artist: 'Nómada Sur' },
    });
    expect(list.find((item) => item.kind === 'artist')).toMatchObject({
      id: id('afin0n'),
      title: 'Banda Propia 1',
      reason: { type: 'similar', artist: 'Nómada Sur' },
    });
    expect(list.every((item) => item.cover?.includes('scdn.co'))).toBe(true);
  });

  it('stores nothing of Spotify but the id', async () => {
    await rateSongs('norte', 5);
    await calculate();
    const text = JSON.stringify((await stored())!.items);
    expect(text).toContain(id('afin0n'));
    expect(text).not.toMatch(/Banda Ajena|Banda Lejana|scdn|spotify\.com|Texto de Spotify/);
  });

  it('changes with a score at once, before the worker calculates it again', async () => {
    await rateSongs('norte', 5);
    await calculate();
    const before = await items();
    const artist = before.find((item) => item.kind === 'artist')!;
    await rate('artist', artist.id, 6);
    // One song of the record is enough, also of one nobody registered.
    await rate('recording', songOf('oeste', 1), 6, id('oeste'));
    const after = (await items()).map((item) => item.id);
    expect(after).not.toContain(artist.id);
    expect(after).not.toContain(id('oeste'));
    expect(after.length).toBeGreaterThanOrEqual(10);

    await calculate();
    const ids = (await stored())!.items.map((item) => item.id);
    expect(ids).not.toContain(artist.id);
    expect(ids).not.toContain(id('oeste'));
  });

  it('notices another edition and a song rated from a single', async () => {
    await rateSongs('norte', 5);
    await calculate();
    const list = (await stored())!;
    const oeste = list.items.find((item) => item.id === id('oeste'))!;
    // The same record with another id of Spotify.
    await db.update(t.recommendation).set({
      items: list.items.map((item) => (item === oeste ? { ...item, id: id('sintapa') } : item)),
    });
    await rate('recording', songOf('oeste', 1), 6, id('oeste'));
    // Until MusicBrainz says they are the same.
    expect((await items()).map((item) => item.title)).toContain('Oeste');
    await enrich('oeste', 6, 'nomada');
    expect((await items()).map((item) => item.title)).not.toContain('Oeste');

    // `mareasingle` and `marea` share the first song.
    await db.update(t.recommendation).set({
      items: [{ ...oeste, id: id('marea'), mbid: randomUUID(), title: 'Marea' }, ...list.items],
    });
    expect((await items())[0]!.id).toBe(id('marea'));
    await rate('recording', songOf('mareasingle', 1), 6, id('mareasingle'));
    expect((await items()).map((item) => item.id)).not.toContain(id('marea'));
  });

  it('completes the list with the group and with the genres of the person', async () => {
    listenBrainz.state.down = ['labs', 'api'];
    await rateSongs('madera', 10, 9, beto);
    await enrich('madera', 10, 'vera');
    await rateSongs('norte', 5);
    await expect(calculate()).rejects.toThrow('listenbrainz');
    const list = await items();
    expect(list.length).toBeGreaterThanOrEqual(10);
    expect(list.find((item) => item.id === id('madera'))).toMatchObject({
      title: 'Madera Propia',
      reason: { type: 'genre', genre: 'indie rock' },
    });
    expect(list.at(-1)).toMatchObject({ title: expect.stringMatching(/^Banda del Género/) });
  });
});

describe('when a source fails', () => {
  it('uses the other address of ListenBrainz', async () => {
    listenBrainz.state.down = ['labs'];
    await rateSongs('norte', 5);
    await calculate();
    expect((await items()).some((item) => item.reason.type === 'similar')).toBe(true);
  });

  it('keeps the list of before when MusicBrainz is down, and asks for another try', async () => {
    await rateSongs('norte', 5);
    await calculate();
    const before = await stored();
    await redis.flushdb();
    musicBrainz.state.down = true;
    await expect(calculate()).rejects.toThrow('musicbrainz');
    expect(await stored()).toEqual(before);
  });

  it('shows the list without covers when Spotify is down', async () => {
    await rateSongs('norte', 5);
    await calculate();
    await redis.flushdb();
    spotify.state.failure = () => ({ status: 503 });
    const list = await items();
    expect(list.length).toBeGreaterThanOrEqual(10);
    expect(list.every((item) => item.cover === null)).toBe(true);
  });

  it('recommends artists without the links of Spotify', async () => {
    await rateSongs('norte', 5);
    await redis.flushdb();
    spotify.state.failure = () => ({ status: 503 });
    await expect(calculate()).rejects.toThrow('spotify');
    expect((await items()).every((item) => item.kind === 'artist')).toBe(true);
  });
});

describe('when it is calculated', () => {
  it('has one job for several changes in a row, some seconds later', async () => {
    await rateSongs('norte', 4);
    expect(await jobs()).toEqual([{ data: { userId: anaId }, singleton_key: anaId, later: true }]);
  });

  it('asks for the first list, an old one or a short one, but not each time', async () => {
    await rateSongs('norte', 5);
    const ask = async () => {
      await pool.query('DELETE FROM pgboss.job');
      await read();
      return (await jobs()).length;
    };
    expect(await ask()).toBe(1);
    await calculate();
    expect(await ask()).toBe(0);

    const age = (hours: number) =>
      db.update(t.recommendation).set({ generatedAt: new Date(Date.now() - hours * 3_600_000) });
    await age(24 * 8);
    expect(await ask()).toBe(1);
    await age(2);
    expect(await ask()).toBe(0);
    const { items: list } = (await stored())!;
    await db.update(t.recommendation).set({ items: list.slice(0, 4) });
    expect(await ask()).toBe(1);
    await age(0);
    expect(await ask()).toBe(0);
  });

  it('forgets the list when there are no scores left', async () => {
    await rateSongs('norte', 1);
    await calculate();
    expect(await stored()).toBeDefined();
    await ana.request(
      'DELETE',
      `/api/reviews/recording/${songOf('norte', 1)}?opId=${randomUUID()}&version=1`,
    );
    await calculate();
    expect(await stored()).toBeUndefined();
  });
});

it('goes in the copy of a device, with nothing of Spotify', async () => {
  await rateSongs('norte', 5);
  await calculate();
  const response = await ana.get('/api/me/offline');
  expect(response.body).not.toMatch(/Banda Ajena|scdn|spotify\.com/);
  const { recommendations } = offlineSchema.parse(response.json());
  expect(recommendations.status).toBe('ready');
  expect((recommendations as Ready).items.map((item) => item.id)).toEqual(
    (await items()).map((item) => item.id),
  );
});

it('needs a session', async () => {
  expect((await new Client(() => app).get('/api/recommendations')).statusCode).toBe(401);
});
