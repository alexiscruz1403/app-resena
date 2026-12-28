import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Redis } from 'ioredis';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDb } from '../src/db/client.js';
import * as t from '../src/db/schema.js';
import { Completador } from '../src/jobs/enrich.js';
import { MusicBrainz } from '../src/jobs/musicbrainz.js';
import type { TrabajoCompletar } from '../src/jobs/queue.js';
import { Cache } from '../src/lib/cache.js';
import { limpiarCatalogo } from './catalog-data.js';
import { databaseUrl, redisUrl } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
const redis = new Redis(redisUrl);
const log = { info: vi.fn(), debug: vi.fn() };

const costa = { artist: { id: randomUUID(), name: 'Costa' } };
const grabaciones = [randomUUID(), randomUUID()];
const GRUPO = randomUUID();
const EDICION = randomUUID();
const media = [
  {
    'track-count': 2,
    tracks: grabaciones.map((id, i) => ({
      title: `Tema ${i + 1}`,
      recording: { id, title: `Tema ${i + 1}`, length: 1000 * (i + 1), isrcs: [`AA${i + 1}`] },
      'artist-credit': [costa],
    })),
  },
];
const base: Record<string, unknown> = {
  [`/release/${EDICION}`]: { id: EDICION, media, 'release-group': { id: GRUPO } },
  [`/release-group/${GRUPO}`]: {
    id: GRUPO,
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
const enlazado = { relations: [{ release: { id: EDICION } }] };

let pedidos: string[];
const completador = (respuestas: Record<string, unknown>) => {
  pedidos = [];
  return new Completador({
    db,
    cache: new Cache(redis, log),
    log,
    mb: {
      pedir: async <T>(ruta: string) => {
        pedidos.push(ruta);
        return (respuestas[ruta] ?? null) as T | null;
      },
    },
  });
};
const trabajo = (extra: Partial<Extract<TrabajoCompletar, { tipo: 'disco' }>> = {}) => ({
  tipo: 'disco' as const,
  id: 'disco-1',
  upc: '0012345',
  artistas: ['artista-1'],
  pistas: [
    { id: 'p1', disco: 1, numero: 1, isrc: 'AA1' },
    { id: 'p2', disco: 1, numero: 2, isrc: 'AA2' },
  ],
  ...extra,
});

beforeEach(async () => {
  await limpiarCatalogo(pool);
  await redis.flushdb();
});
afterAll(async () => {
  await limpiarCatalogo(pool);
  redis.disconnect();
  await pool.end();
});

describe('record', () => {
  it('stores what MusicBrainz knows, and running it again changes nothing', async () => {
    const c = completador({ ...base, '/url': enlazado });
    await c.completar(trabajo());
    const [disco] = await db.select().from(t.releaseGroup);
    expect(disco).toMatchObject({
      mbid: GRUPO,
      title: 'Marea',
      kind: 'ep',
      year: 1999,
      trackCount: 2,
    });
    expect((await db.select().from(t.recording)).map((r) => [r.isrc, r.title]).sort()).toEqual([
      ['AA1', 'Tema 1'],
      ['AA2', 'Tema 2'],
    ]);
    const generos = await db.select().from(t.resourceGenre).orderBy(t.resourceGenre.position);
    expect(generos).toHaveLength(2);
    const nombres = await db.select().from(t.genre);
    expect(nombres.find((g) => g.id === generos[0]?.genreId)?.name).toBe('rock');
    expect(await db.select().from(t.externalRef)).toHaveLength(4);

    const antes = pedidos.length;
    await c.completar(trabajo());
    expect(pedidos).toHaveLength(antes);
    expect(await db.select().from(t.releaseGroup)).toHaveLength(1);
  });

  it('finds it by the barcode, ignoring the zeros in front', async () => {
    const releases = [
      { id: randomUUID(), barcode: '999', 'track-count': 2 },
      { id: EDICION, barcode: '12345', 'track-count': 2 },
    ];
    await completador({ ...base, '/release': { releases } }).completar(trabajo());
    expect(await db.select().from(t.releaseGroup)).toHaveLength(1);
  });

  it('finds it by the songs, but not in a compilation that has one of them', async () => {
    const con = (cantidad: number, id = EDICION) => ({
      recordings: [{ releases: [{ id, media: [{ 'track-count': cantidad }] }] }],
    });
    await completador({ ...base, '/isrc/AA1': con(20), '/isrc/AA2': con(20) }).completar(trabajo());
    expect(await db.select().from(t.releaseGroup)).toHaveLength(0);

    await completador({ ...base, '/isrc/AA1': con(2), '/isrc/AA2': con(2) }).completar(trabajo());
    expect(await db.select().from(t.releaseGroup)).toHaveLength(1);
  });

  it('stores nothing without a match, and remembers it for a week', async () => {
    await completador({}).completar(trabajo());
    for (const tabla of [t.releaseGroup, t.recording, t.artist, t.externalRef]) {
      expect(await db.select().from(tabla)).toEqual([]);
    }
    expect(await redis.ttl('mb:1:sin:disco:disco-1')).toBeGreaterThan(6 * 86_400);
  });

  it('shares a recording between two records', async () => {
    const c = completador({ ...base, '/url': enlazado });
    await c.completar(trabajo());
    await c.completar(
      trabajo({ id: 'disco-2', pistas: [{ id: 'otro', disco: 1, numero: 1, isrc: 'AA1' }] }),
    );
    expect(await db.select().from(t.track)).toHaveLength(3);
    expect(await db.select().from(t.recording)).toHaveLength(2);
    expect(await db.select().from(t.artist)).toHaveLength(1);
  });

  it('joins two rows that turn out to be the same recording', async () => {
    const [porIsrc] = await db.insert(t.recording).values({ isrc: 'AA1' }).returning();
    const [porMbid] = await db.insert(t.recording).values({ mbid: grabaciones[0]! }).returning();
    await db.insert(t.externalRef).values({
      provider: 'spotify',
      kind: 'recording',
      externalId: 'p1',
      recordingId: porIsrc!.id,
    });
    await completador({ ...base, '/url': enlazado }).completar(trabajo());
    const filas = await db.select().from(t.recording);
    expect(filas).toHaveLength(2);
    expect(filas.find((f) => f.id === porMbid!.id)).toMatchObject({ isrc: 'AA1', title: 'Tema 1' });
    const refs = await db.select().from(t.externalRef);
    expect(refs.find((r) => r.externalId === 'p1')?.recordingId).toBe(porMbid!.id);
  });
});

describe('artist', () => {
  it('stores the genres and leaves the discography in Redis', async () => {
    const mbid = costa.artist.id;
    await completador({
      '/url': { relations: [{ artist: { id: mbid } }] },
      [`/artist/${mbid}`]: { id: mbid, name: 'Costa', genres: [{ name: 'rock', count: 1 }] },
      '/release-group': {
        'release-group-count': 1,
        'release-groups': [{ id: GRUPO, title: 'Marea', 'primary-type': 'EP' }],
      },
    }).completar({ tipo: 'artista', id: 'artista-1' });
    expect(await db.select().from(t.artist)).toMatchObject([{ mbid, name: 'Costa' }]);
    expect(await db.select().from(t.resourceGenre)).toHaveLength(1);
    expect(JSON.parse((await redis.get('mb:1:discos:artista-1'))!)).toEqual([
      { titulo: 'Marea', tipo: 'ep', anio: null },
    ]);
  });
});

describe('MusicBrainz client', () => {
  const conServidor = async (
    estados: number[],
    probar: (
      mb: MusicBrainz,
      llegadas: { agente: string | undefined; a: number }[],
    ) => Promise<void>,
  ) => {
    const llegadas: { agente: string | undefined; a: number }[] = [];
    const servidor = createServer((request, response) => {
      llegadas.push({ agente: request.headers['user-agent'], a: performance.now() });
      response.writeHead(estados.shift() ?? 200).end('{"ok":true}');
    });
    await new Promise<void>((listo) => servidor.listen(0, '127.0.0.1', listo));
    const mb = new MusicBrainz({
      url: `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`,
      userAgent: 'Vynlist/x (https://example.com)',
      log,
      intervaloMs: 100,
      esperasMs: [1, 1],
    });
    try {
      await probar(mb, llegadas);
    } finally {
      servidor.closeAllConnections();
      servidor.close();
    }
  };

  it('spaces the requests, tries again after a 503 and says who it is', () =>
    conServidor([503, 200, 200], async (mb, llegadas) => {
      const respuestas = await Promise.all([mb.pedir('/a'), mb.pedir('/b')]);
      expect(respuestas).toEqual([{ ok: true }, { ok: true }]);
      expect(llegadas).toHaveLength(3);
      expect(llegadas[0]?.agente).toContain('https://example.com');
      expect(llegadas[2]!.a - llegadas[0]!.a).toBeGreaterThan(180);
    }));

  it('is null for a 404, and fails when it never answers', () =>
    conServidor([404, 503, 503, 503], async (mb) => {
      expect(await mb.pedir('/a')).toBeNull();
      await expect(mb.pedir('/b')).rejects.toThrow('status 503');
      // One failure does not block the next request.
      expect(await mb.pedir('/c')).toEqual({ ok: true });
    }));
});
