import { artistaSchema, busquedaSchema, discografiaSchema, discoSchema } from '@vynlist/shared';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { crearSpotifySimulado, id } from '../../../e2e/fakes/spotify.js';
import { buildApp } from '../src/app.js';
import { createDb } from '../src/db/client.js';
import { COLA_COMPLETAR } from '../src/jobs/queue.js';
import { limpiarCatalogo, sembrarDisco } from './catalog-data.js';
import { databaseUrl, downRedisUrl, redisUrl, testEnv } from './helpers.js';

const { db, pool } = createDb(databaseUrl, 2);
const redis = new Redis(redisUrl);
let simulado: Awaited<ReturnType<typeof crearSpotifySimulado>>;
let app: Awaited<ReturnType<typeof buildApp>>;

const start = async (extra: Record<string, string> = {}) => {
  app = await buildApp(
    testEnv({
      CATALOG_ENABLED: 'true',
      SPOTIFY_CLIENT_ID: 'id',
      SPOTIFY_CLIENT_SECRET: 'secret',
      SPOTIFY_API_URL: `${simulado.url}/v1`,
      SPOTIFY_ACCOUNTS_URL: simulado.url,
      ...extra,
    }),
  );
  if (!extra['REDIS_URL']) {
    await vi.waitFor(() => expect(app.redis.status).toBe('ready'), 5_000);
  }
};
const caer = () => (simulado.estado.falla = () => ({ status: 503 }));
const trabajos = async () =>
  (await pool.query('SELECT data FROM pgboss.job WHERE name = $1', [COLA_COMPLETAR])).rows.map(
    (fila) => fila.data,
  );

beforeEach(async () => {
  simulado = await crearSpotifySimulado();
  await redis.flushdb();
  await limpiarCatalogo(pool);
});
afterEach(async () => {
  await app.close();
  await simulado.cerrar();
});
afterAll(async () => {
  await limpiarCatalogo(pool);
  redis.disconnect();
  await pool.end();
});

describe('record', () => {
  it('comes from Redis the second time, without asking Spotify', async () => {
    await start();
    const primera = await app.inject(`/api/resources/release/${id('marea')}`);
    expect(primera.statusCode).toBe(200);
    expect(primera.headers['x-cache']).toBe('MISS');
    const pedidos = simulado.estado.pedidos.length;

    const segunda = await app.inject(`/api/resources/release/${id('marea')}`);
    expect(segunda.headers['x-cache']).toBe('HIT');
    expect(simulado.estado.pedidos).toHaveLength(pedidos);
    expect(segunda.json()).toEqual(primera.json());

    const disco = discoSchema.parse(segunda.json());
    expect(disco).toMatchObject({ spotify: 'ok', title: 'Marea Baja', genres: [] });
    expect(disco.tracks).toHaveLength(12);
    expect(disco.player.embedUrl).toContain('/embed/album/');
    // Everything from Spotify has an end.
    for (const clave of await redis.keys('spotify:*')) {
      expect(await redis.ttl(clave)).toBeGreaterThan(0);
    }
  });

  it('shares one request between two people that open it at once', async () => {
    await start();
    await Promise.all([1, 2, 3].map(() => app.inject(`/api/resources/release/${id('marea')}`)));
    const albumes = simulado.estado.pedidos.filter((p) => p.startsWith('/v1/albums'));
    expect(albumes).toHaveLength(1);
  });

  it('queues one job, and no text from Spotify reaches PostgreSQL', async () => {
    await start();
    await app.inject(`/api/resources/release/${id('marea')}`);
    await app.inject(`/api/resources/release/${id('marea')}`);
    const datos = await trabajos();
    expect(datos).toHaveLength(1);
    expect(datos[0]).toMatchObject({ tipo: 'disco', id: id('marea'), upc: '0123456789012' });
    expect(datos[0].pistas[0].isrc).toBe('XXMAREA00001');
    expect(JSON.stringify(datos)).not.toMatch(/Marea Baja|Costa Fantasma|Texto de Spotify/);
    expect((await pool.query('SELECT 1 FROM release_group')).rows).toEqual([]);
  });

  it('shows the kind, the original year and the genre as soon as they are known', async () => {
    await start();
    await app.inject(`/api/resources/release/${id('marea')}`);
    await sembrarDisco(db, { idSpotify: id('marea'), kind: 'ep', year: 1999, generos: ['rock'] });
    const respuesta = await app.inject(`/api/resources/release/${id('marea')}`);
    expect(respuesta.headers['x-cache']).toBe('HIT');
    expect(respuesta.json()).toMatchObject({ kind: 'ep', year: 1999, genres: ['rock'] });
  });

  it('answers 404 for one that does not exist, and 400 for a wrong id', async () => {
    await start();
    expect((await app.inject(`/api/resources/release/${id('nada')}`)).statusCode).toBe(404);
    expect((await app.inject('/api/resources/release/nada')).statusCode).toBe(400);
  });
});

describe('without Redis', () => {
  it('works, asking Spotify every time', async () => {
    await start({ REDIS_URL: downRedisUrl });
    for (let i = 0; i < 2; i++) {
      const respuesta = await app.inject(`/api/resources/release/${id('marea')}`);
      expect(respuesta.statusCode).toBe(200);
      expect(respuesta.headers['x-cache']).toBe('MISS');
    }
  });
});

describe('with Spotify down', () => {
  it('shows our own data and says so', async () => {
    await start();
    caer();
    await sembrarDisco(db, { idSpotify: id('marea'), generos: ['rock'] });
    const disco = discoSchema.parse(
      (await app.inject(`/api/resources/release/${id('marea')}`)).json(),
    );
    expect(disco).toMatchObject({
      spotify: 'down',
      title: 'Título propio',
      cover: null,
      genres: ['rock'],
      artists: [{ id: id('costa'), name: 'Artista propio' }],
      tracks: [{ position: 1, title: 'Canción propia' }],
    });

    const artista = artistaSchema.parse(
      (await app.inject(`/api/resources/artist/${id('costa')}`)).json(),
    );
    expect(artista).toMatchObject({ spotify: 'down', name: 'Artista propio', image: null });

    const discos = discografiaSchema.parse(
      (await app.inject(`/api/artists/${id('costa')}/releases`)).json(),
    );
    expect(discos).toMatchObject({ spotify: 'down', partial: true, total: 1 });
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
  ])('searches our own data: %s', async (consulta, discos, artistas) => {
    await start();
    caer();
    await sembrarDisco(db, { idSpotify: id('marea') });
    const respuesta = await app.inject(
      `/api/search?${encodeURI(consulta).replace('%2525', '%25')}`,
    );
    const busqueda = busquedaSchema.parse(respuesta.json());
    expect(busqueda.spotify).toBe('down');
    expect([busqueda.releases.length, busqueda.artists.length]).toEqual([discos, artistas]);
  });

  it('answers 503 when there is nothing to show, and recovers', async () => {
    await start();
    caer();
    const caida = await app.inject(`/api/resources/release/${id('marea')}`);
    expect(caida.statusCode).toBe(503);
    expect(caida.json()).toMatchObject({ error: 'provider_down' });
    simulado.estado.falla = () => undefined;
    expect((await app.inject(`/api/resources/release/${id('marea')}`)).statusCode).toBe(200);
  });
});

describe('search and discography', () => {
  it('keeps a search in Redis', async () => {
    await start();
    const primera = await app.inject('/api/search?q=Marea%20');
    expect(busquedaSchema.parse(primera.json()).releases).toHaveLength(3);
    const segunda = await app.inject('/api/search?q=marea');
    expect(segunda.headers['x-cache']).toBe('HIT');
    expect((await app.inject('/api/search?q=%20')).statusCode).toBe(400);
  });

  it('counts every kind from the first page, with the corrections of MusicBrainz', async () => {
    await start();
    await redis.set(
      `mb:1:discos:${id('costa')}`,
      JSON.stringify([{ titulo: 'Arena Fina', tipo: 'ep', anio: 2024 }]),
    );
    const ruta = `/api/artists/${id('costa')}/releases`;
    const primera = discografiaSchema.parse((await app.inject(ruta)).json());
    expect(primera.counts).toEqual({ all: 25, album: 3, ep: 1, single: 21, other: 0 });
    expect(primera).toMatchObject({ pages: 3, partial: false });
    expect(primera.releases[0]?.title).toBe('Arena Fina');
    const ep = await app.inject(`${ruta}?kind=ep`);
    expect(ep.headers['x-cache']).toBe('HIT');
    expect(ep.json()).toMatchObject({ total: 1, page: 1 });
  });

  it('says when a part is missing', async () => {
    await start();
    const albumes = () => simulado.estado.pedidos.filter((p) => p.includes('/albums')).length;
    simulado.estado.falla = (ruta) =>
      ruta.endsWith('/albums') && albumes() > 1 ? { status: 429 } : undefined;
    const respuesta = await app.inject(`/api/artists/${id('costa')}/releases`);
    expect(respuesta.json()).toMatchObject({ spotify: 'ok', partial: true });
    expect(await redis.ttl(`spotify:2:discos:${id('costa')}`)).toBeLessThanOrEqual(300);
  });
});

it('is closed unless it is turned on', async () => {
  await start({ CATALOG_ENABLED: 'false' });
  for (const ruta of [
    '/api/search?q=marea',
    `/api/resources/release/${id('marea')}`,
    `/api/resources/artist/${id('costa')}`,
    `/api/artists/${id('costa')}/releases`,
  ]) {
    expect((await app.inject(ruta)).statusCode).toBe(404);
  }
  expect((await app.inject('/api/health')).json()).toMatchObject({ catalog: false });
  expect(simulado.estado.pedidos).toEqual([]);
});
