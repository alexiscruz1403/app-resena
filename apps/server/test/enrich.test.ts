import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { eq } from 'drizzle-orm';
import { Redis } from 'ioredis';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '../src/db/client.js';
import * as t from '../src/db/schema.js';
import { Enricher } from '../src/jobs/enrich.js';
import { MusicBrainz } from '../src/jobs/musicbrainz.js';
import type { EnrichJob } from '../src/jobs/queue.js';
import { Cache } from '../src/lib/cache.js';
import { registerRelease } from '../src/modules/catalog/register.js';
import { clearAccounts, seedUser } from './accounts-data.js';
import { clearCatalog } from './catalog-data.js';
import { databaseUrl, redisUrl } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
const redis = new Redis(redisUrl);
const log = { info: vi.fn(), debug: vi.fn() };

const costa = { artist: { id: randomUUID(), name: 'Costa' } };
const recordings = [randomUUID(), randomUUID()];
const GROUP = randomUUID();
const EDITION = randomUUID();
const media = [
  {
    'track-count': 2,
    tracks: recordings.map((id, i) => ({
      title: `Tema ${i + 1}`,
      recording: { id, title: `Tema ${i + 1}`, length: 1000 * (i + 1), isrcs: [`AA${i + 1}`] },
      'artist-credit': [costa],
    })),
  },
];
const base: Record<string, unknown> = {
  [`/release/${EDITION}`]: { id: EDITION, media, 'release-group': { id: GROUP } },
  [`/release-group/${GROUP}`]: {
    id: GROUP,
    title: 'Marea',
    'primary-type': 'EP',
    'first-release-date': '1999-05',
    'artist-credit': [costa],
    genres: [
      { name: 'pop', count: 1 },
      { name: 'rock', count: 5 },
    ],
  },
};
const linked = { relations: [{ release: { id: EDITION } }] };

let requests: string[];
const enricher = (responses: Record<string, unknown>) => {
  requests = [];
  return new Enricher({
    db,
    cache: new Cache(redis, log),
    log,
    mb: {
      get: async <T>(path: string) => {
        requests.push(path);
        return (responses[path] ?? null) as T | null;
      },
    },
  });
};
const job = (extra: Partial<Extract<EnrichJob, { kind: 'release' }>> = {}) => ({
  kind: 'release' as const,
  id: 'release-1',
  upc: '0012345',
  artists: ['artist-1'],
  tracks: [
    { id: 'p1', disc: 1, position: 1, isrc: 'AA1' },
    { id: 'p2', disc: 1, position: 2, isrc: 'AA2' },
  ],
  ...extra,
});

beforeEach(async () => {
  await clearCatalog(pool);
  await clearAccounts(pool);
  await redis.flushdb();
});
afterAll(async () => {
  await clearCatalog(pool);
  await clearAccounts(pool);
  redis.disconnect();
  await pool.end();
});

describe('record', () => {
  it('stores what MusicBrainz knows, and running it again changes nothing', async () => {
    const c = enricher({ ...base, '/url': linked });
    await c.enrich(job());
    const [release] = await db.select().from(t.releaseGroup);
    expect(release).toMatchObject({
      mbid: GROUP,
      title: 'Marea',
      kind: 'ep',
      year: 1999,
      trackCount: 2,
    });
    expect((await db.select().from(t.recording)).map((r) => [r.isrc, r.title]).sort()).toEqual([
      ['AA1', 'Tema 1'],
      ['AA2', 'Tema 2'],
    ]);
    const genres = await db.select().from(t.resourceGenre).orderBy(t.resourceGenre.position);
    expect(genres).toHaveLength(2);
    const artistNames = await db.select().from(t.genre);
    expect(artistNames.find((g) => g.id === genres[0]?.genreId)?.name).toBe('rock');
    expect(await db.select().from(t.externalRef)).toHaveLength(4);

    const before = requests.length;
    await c.enrich(job());
    expect(requests).toHaveLength(before);
    expect(await db.select().from(t.releaseGroup)).toHaveLength(1);
  });

  it('finds it by the barcode, ignoring the zeros in front', async () => {
    const releases = [
      { id: randomUUID(), barcode: '999', 'track-count': 2 },
      { id: EDITION, barcode: '12345', 'track-count': 2 },
    ];
    await enricher({ ...base, '/release': { releases } }).enrich(job());
    expect(await db.select().from(t.releaseGroup)).toHaveLength(1);
  });

  it('finds it by the songs, but not in a compilation that has one of them', async () => {
    const withCount = (count: number, id = EDITION) => ({
      recordings: [{ releases: [{ id, media: [{ 'track-count': count }] }] }],
    });
    await enricher({ ...base, '/isrc/AA1': withCount(20), '/isrc/AA2': withCount(20) }).enrich(
      job(),
    );
    expect(await db.select().from(t.releaseGroup)).toHaveLength(0);

    await enricher({ ...base, '/isrc/AA1': withCount(2), '/isrc/AA2': withCount(2) }).enrich(job());
    expect(await db.select().from(t.releaseGroup)).toHaveLength(1);
  });

  it('stores nothing without a match, and remembers it for a week', async () => {
    await enricher({}).enrich(job());
    for (const table of [t.releaseGroup, t.recording, t.artist, t.externalRef]) {
      expect(await db.select().from(table)).toEqual([]);
    }
    expect(await redis.ttl('mb:2:no-match:release:release-1')).toBeGreaterThan(6 * 86_400);
  });

  it('shares a recording between two records', async () => {
    const c = enricher({ ...base, '/url': linked });
    await c.enrich(job());
    await c.enrich(
      job({ id: 'release-2', tracks: [{ id: 'otro', disc: 1, position: 1, isrc: 'AA1' }] }),
    );
    expect(await db.select().from(t.track)).toHaveLength(3);
    expect(await db.select().from(t.recording)).toHaveLength(2);
    expect(await db.select().from(t.artist)).toHaveLength(1);
  });

  it('joins two rows that turn out to be the same recording', async () => {
    const [byIsrc] = await db.insert(t.recording).values({ isrc: 'AA1' }).returning();
    const [byMbid] = await db.insert(t.recording).values({ mbid: recordings[0]! }).returning();
    await db.insert(t.externalRef).values({
      provider: 'spotify',
      kind: 'recording',
      externalId: 'p1',
      recordingId: byIsrc!.id,
    });
    await enricher({ ...base, '/url': linked }).enrich(job());
    const rows = await db.select().from(t.recording);
    expect(rows).toHaveLength(2);
    expect(rows.find((f) => f.id === byMbid!.id)).toMatchObject({ isrc: 'AA1', title: 'Tema 1' });
    const refs = await db.select().from(t.externalRef);
    expect(refs.find((r) => r.externalId === 'p1')?.recordingId).toBe(byMbid!.id);
  });
});

describe('reviewed before MusicBrainz answered', () => {
  const release = {
    id: 'release-1',
    artists: ['artist-1'],
    tracks: job().tracks,
  };
  const review = async (values: Omit<typeof t.review.$inferInsert, 'userId'>, name = 'ana') => {
    const [user] = await db.select().from(t.appUser).where(eq(t.appUser.username, name));
    const [row] = await db
      .insert(t.review)
      .values({ userId: user?.id ?? (await seedUser(db, name)), ...values })
      .returning();
    return row!;
  };
  const refs = async () =>
    new Map((await db.select().from(t.externalRef)).map((ref) => [ref.externalId, ref]));

  it('fills in the same row, with its reviews', async () => {
    await registerRelease(db, release);
    const [before] = await db.select().from(t.releaseGroup);
    expect(before).toMatchObject({ title: null, kind: 'other' });
    const { artistId } = (await refs()).get('artist-1')!;
    const written = await review({ releaseGroupId: before!.id, body: 'Texto' });
    const artist = await review({ artistId, score: 9 });

    await enricher({ ...base, '/url': linked }).enrich(job());
    expect(await db.select().from(t.releaseGroup)).toMatchObject([
      { id: before!.id, title: 'Marea', kind: 'ep', year: 1999 },
    ]);
    expect(await db.select().from(t.track)).toHaveLength(2);
    const [costaRow, ...others] = await db.select().from(t.artist);
    expect(others).toEqual([]);
    expect(costaRow).toMatchObject({ name: 'Costa', mbid: costa.artist.id });
    const reviews = await db.select().from(t.review);
    expect(reviews.find((r) => r.id === written.id)).toMatchObject({ body: 'Texto' });
    expect(reviews.find((r) => r.id === artist.id)).toMatchObject({ artistId: costaRow!.id });
  });

  it('keeps the most recent review when two songs become one', async () => {
    await registerRelease(db, release);
    const registered = (await refs()).get('p1')!.recordingId!;
    const releaseGroupId = (await refs()).get('release-1')!.releaseGroupId!;
    const [other] = await db.insert(t.recording).values({ mbid: recordings[0]! }).returning();
    await review({ recordingId: other!.id, score: 3, updatedAt: new Date('2026-01-01') });
    await review({ recordingId: registered, score: 8, updatedAt: new Date('2026-02-01') });
    await review({ recordingId: registered, score: 5 }, 'beto');
    const average = await review({ releaseGroupId, score: 3, tracksRated: 1 });

    await enricher({ ...base, '/url': linked }).enrich(job());
    const songs = (await db.select().from(t.review)).filter((r) => r.recordingId);
    expect(songs.map((r) => [r.recordingId, r.score]).sort()).toEqual([
      [other!.id, 5],
      [other!.id, 8],
    ]);
    const [row] = await db.select().from(t.review).where(eq(t.review.id, average.id));
    expect(row).toMatchObject({ score: 8, tracksRated: 1 });
  });
});

describe('artist', () => {
  it('stores the genres and leaves the discography in Redis', async () => {
    const mbid = costa.artist.id;
    await enricher({
      '/url': { relations: [{ artist: { id: mbid } }] },
      [`/artist/${mbid}`]: { id: mbid, name: 'Costa', genres: [{ name: 'rock', count: 1 }] },
      '/release-group': {
        'release-group-count': 1,
        'release-groups': [{ id: GROUP, title: 'Marea', 'primary-type': 'EP' }],
      },
    }).enrich({ kind: 'artist', id: 'artist-1' });
    expect(await db.select().from(t.artist)).toMatchObject([{ mbid, name: 'Costa' }]);
    expect(await db.select().from(t.resourceGenre)).toHaveLength(1);
    expect(JSON.parse((await redis.get('mb:2:releases:artist-1'))!)).toEqual([
      { title: 'Marea', kind: 'ep', year: null },
    ]);
  });
});

describe('MusicBrainz client', () => {
  const withServer = async (
    statuses: number[],
    run: (mb: MusicBrainz, arrivals: { agent: string | undefined; a: number }[]) => Promise<void>,
  ) => {
    const arrivals: { agent: string | undefined; a: number }[] = [];
    const server = createServer((request, response) => {
      arrivals.push({ agent: request.headers['user-agent'], a: performance.now() });
      response.writeHead(statuses.shift() ?? 200).end('{"ok":true}');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const mb = new MusicBrainz({
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      userAgent: 'Vinlist/x (https://example.com)',
      log,
      intervalMs: 100,
      waitsMs: [1, 1],
    });
    try {
      await run(mb, arrivals);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  };

  it('spaces the requests, tries again after a 503 and says who it is', () =>
    withServer([503, 200, 200], async (mb, arrivals) => {
      // Not from the first arrival: opening the connection delays only that one.
      const start = performance.now();
      const responses = await Promise.all([mb.get('/a'), mb.get('/b')]);
      expect(responses).toEqual([{ ok: true }, { ok: true }]);
      expect(arrivals).toHaveLength(3);
      expect(arrivals[0]?.agent).toContain('https://example.com');
      expect(arrivals[2]!.a - start).toBeGreaterThan(180);
    }));

  it('is null for a 404, and fails when it never answers', () =>
    withServer([404, 503, 503, 503], async (mb) => {
      expect(await mb.get('/a')).toBeNull();
      await expect(mb.get('/b')).rejects.toThrow('status 503');
      // One failure does not block the next request.
      expect(await mb.get('/c')).toEqual({ ok: true });
    }));
});
