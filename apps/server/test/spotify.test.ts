import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { crearSpotifySimulado, id } from '../../../e2e/fakes/spotify.js';
import { ProveedorCaido } from '../src/modules/catalog/providers/provider.js';
import { Spotify } from '../src/modules/catalog/providers/spotify.js';

let simulado: Awaited<ReturnType<typeof crearSpotifySimulado>>;
let spotify: Spotify;
const log = { warn: vi.fn() };
const crear = (extra: { clientId?: string | undefined; timeoutMs?: number } = {}) =>
  new Spotify({
    apiUrl: `${simulado.url}/v1`,
    accountsUrl: simulado.url,
    clientId: 'id',
    clientSecret: 'secret',
    log,
    ...extra,
  });
const consulta = { q: 'marea', kind: 'all', offset: 0 } as const;

beforeEach(async () => {
  simulado = await crearSpotifySimulado();
  spotify = crear();
  log.warn.mockClear();
});
afterEach(() => simulado.cerrar());

const pedidos = (parte: string) => simulado.estado.pedidos.filter((p) => p.includes(parte));

describe('search', () => {
  it('brings records and artists, with the cover in a small size', async () => {
    const resultado = await spotify.buscar({ ...consulta, q: 'costa' });
    expect(resultado.artists.map((a) => a.name)).toEqual(['Costa Fantasma']);
    expect(resultado.releases).toHaveLength(10);
    expect(resultado.releases[0]).toMatchObject({ title: 'Marea Baja', year: 2022, kind: 'album' });
    expect(resultado.releases[0]?.cover).toContain('-300');
    expect(resultado.nextOffset).toBe(10);
  });

  it('reads more pages when the kind leaves few results', async () => {
    const albumes = await spotify.buscar({ ...consulta, q: 'costa', kind: 'albums' });
    expect(albumes.releases.map((d) => d.title)).toEqual([
      'Marea Baja',
      'Marea Baja (Deluxe)',
      'Demos del Garage',
    ]);
    expect(pedidos('/search')).toHaveLength(3);
    const sencillos = await spotify.buscar({ ...consulta, q: 'costa', kind: 'singles' });
    expect(sencillos.releases.every((d) => d.kind === 'single')).toBe(true);
  });

  it('filters by artist, and a quote cannot break the filter', async () => {
    const { releases, artists } = await spotify.buscar({ ...consulta, q: 'm', artist: 'vera"' });
    expect(releases.map((d) => d.title)).toEqual(['Madera']);
    expect(artists).toEqual([]);
  });

  it('pages the artists', async () => {
    const resultado = await spotify.buscar({ ...consulta, q: 'a', kind: 'artists' });
    expect(resultado).toMatchObject({ releases: [], nextOffset: null });
    expect(resultado.artists).toHaveLength(2);
  });
});

describe('record', () => {
  it('brings every song with its ISRC, also over 50', async () => {
    const disco = await spotify.disco(id('mareadeluxe'));
    expect(disco?.tracks.map((p) => p.position)).toEqual(
      Array.from({ length: 60 }, (_, i) => i + 1),
    );
    expect(disco?.tracks.every((p) => p.isrc)).toBe(true);
  });

  it('works without the ISRC when the batch fails', async () => {
    simulado.estado.falla = (ruta) => (ruta === '/v1/tracks' ? { status: 403 } : undefined);
    const disco = await spotify.disco(id('marea'));
    expect(disco?.tracks).toHaveLength(12);
    expect(disco?.tracks[0]?.isrc).toBeNull();
  });

  it('never shows a record with songs missing', async () => {
    simulado.estado.falla = (ruta) => (ruta.endsWith('/tracks') ? { status: 500 } : undefined);
    await expect(spotify.disco(id('mareadeluxe'))).rejects.toThrow(ProveedorCaido);
  });

  it('is null when it does not exist', async () => {
    expect(await spotify.disco(id('nada'))).toBeNull();
    expect(await spotify.artista(id('nada'))).toBeNull();
    expect(await spotify.discografia(id('nada'))).toBeNull();
  });
});

describe('discography', () => {
  it('reads every page', async () => {
    const lista = await spotify.discografia(id('costa'));
    expect(lista?.parcial).toBe(false);
    expect(lista?.discos).toHaveLength(25);
  });

  it('keeps what it has when Spotify stops halfway', async () => {
    simulado.estado.falla = (ruta) =>
      ruta.endsWith('/albums') && pedidos('include_groups=single').length > 1
        ? { status: 429, headers: { 'retry-after': '30' } }
        : undefined;
    const lista = await spotify.discografia(id('costa'));
    expect(lista?.parcial).toBe(true);
    expect(lista?.discos).toHaveLength(13);
  });
});

describe('failures', () => {
  it('asks for one token, and for another when it expires', async () => {
    await Promise.all([spotify.buscar(consulta), spotify.artista(id('costa'))]);
    expect(pedidos('/api/token')).toHaveLength(1);
    simulado.estado.token = 'token-2';
    await spotify.buscar(consulta);
    expect(pedidos('/api/token')).toHaveLength(2);
  });

  it('gives up if the new token does not work either', async () => {
    simulado.estado.falla = (ruta) => (ruta === '/v1/search' ? { status: 401 } : undefined);
    await expect(spotify.buscar(consulta)).rejects.toThrow(ProveedorCaido);
    expect(pedidos('/search')).toHaveLength(2);
  });

  it('stops asking until the wait of a 429 is over', async () => {
    simulado.estado.falla = (ruta) =>
      ruta === '/v1/search' ? { status: 429, headers: { 'retry-after': '30' } } : undefined;
    await expect(spotify.buscar(consulta)).rejects.toThrow(ProveedorCaido);
    simulado.estado.falla = () => undefined;
    await expect(spotify.buscar(consulta)).rejects.toThrow('paused');
    expect(pedidos('/search')).toHaveLength(1);

    const ahora = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(ahora + 31_000);
    await expect(spotify.buscar(consulta)).resolves.toBeDefined();
    vi.restoreAllMocks();
  });

  it('warns about Premium with a 403', async () => {
    simulado.estado.falla = (ruta) => (ruta === '/v1/search' ? { status: 403 } : undefined);
    await expect(spotify.buscar(consulta)).rejects.toThrow(ProveedorCaido);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('Premium'));
  });

  it('does not wait forever', async () => {
    simulado.estado.falla = () => 'cuelga';
    await expect(crear({ timeoutMs: 100 }).buscar(consulta)).rejects.toThrow('no answer');
  });

  it('says so without credentials, and asks nothing', async () => {
    await expect(crear({ clientId: undefined }).buscar(consulta)).rejects.toThrow('credentials');
    expect(simulado.estado.pedidos).toEqual([]);
  });
});
