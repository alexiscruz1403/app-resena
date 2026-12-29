import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeSpotify, id } from '../../../e2e/fakes/spotify.js';
import { ProviderDown } from '../src/modules/catalog/providers/provider.js';
import { Spotify } from '../src/modules/catalog/providers/spotify.js';

let fake: Awaited<ReturnType<typeof createFakeSpotify>>;
let spotify: Spotify;
const log = { warn: vi.fn() };
const create = (extra: { clientId?: string | undefined; timeoutMs?: number } = {}) =>
  new Spotify({
    apiUrl: `${fake.url}/v1`,
    accountsUrl: fake.url,
    clientId: 'id',
    clientSecret: 'secret',
    log,
    ...extra,
  });
const query = { q: 'marea', kind: 'all', offset: 0 } as const;

beforeEach(async () => {
  fake = await createFakeSpotify();
  spotify = create();
  log.warn.mockClear();
});
afterEach(() => fake.close());

const requests = (part: string) => fake.state.requests.filter((p) => p.includes(part));

describe('search', () => {
  it('brings records and artists, with the cover in a small size', async () => {
    const result = await spotify.search({ ...query, q: 'costa' });
    expect(result.artists.map((a) => a.name)).toEqual(['Costa Fantasma']);
    expect(result.releases).toHaveLength(10);
    expect(result.releases[0]).toMatchObject({ title: 'Marea Baja', year: 2022, kind: 'album' });
    expect(result.releases[0]?.cover).toContain('-300');
    expect(result.nextOffset).toBe(10);
  });

  it('reads more pages when the kind leaves few results', async () => {
    const albums = await spotify.search({ ...query, q: 'costa', kind: 'albums' });
    expect(albums.releases.map((d) => d.title)).toEqual([
      'Marea Baja',
      'Marea Baja (Deluxe)',
      'Demos del Garage',
    ]);
    expect(requests('/search')).toHaveLength(3);
    const singles = await spotify.search({ ...query, q: 'costa', kind: 'singles' });
    expect(singles.releases.every((d) => d.kind === 'single')).toBe(true);
  });

  it('filters by artist, and a quote cannot break the filter', async () => {
    const { releases, artists } = await spotify.search({ ...query, q: 'm', artist: 'vera"' });
    expect(releases.map((d) => d.title)).toEqual(['Madera']);
    expect(artists).toEqual([]);
  });

  it('pages the artists', async () => {
    const result = await spotify.search({ ...query, q: 'a', kind: 'artists' });
    expect(result).toMatchObject({ releases: [], nextOffset: null });
    expect(result.artists).toHaveLength(2);
  });
});

describe('record', () => {
  it('brings every song with its ISRC, also over 50', async () => {
    const release = await spotify.release(id('mareadeluxe'));
    expect(release?.tracks.map((p) => p.position)).toEqual(
      Array.from({ length: 60 }, (_, i) => i + 1),
    );
    expect(release?.tracks.every((p) => p.isrc)).toBe(true);
  });

  it('works without the ISRC when the batch fails', async () => {
    fake.state.failure = (path) => (path === '/v1/tracks' ? { status: 403 } : undefined);
    const release = await spotify.release(id('marea'));
    expect(release?.tracks).toHaveLength(12);
    expect(release?.tracks[0]?.isrc).toBeNull();
  });

  it('never shows a record with songs missing', async () => {
    fake.state.failure = (path) => (path.endsWith('/tracks') ? { status: 500 } : undefined);
    await expect(spotify.release(id('mareadeluxe'))).rejects.toThrow(ProviderDown);
  });

  it('is null when it does not exist', async () => {
    expect(await spotify.release(id('nada'))).toBeNull();
    expect(await spotify.artist(id('nada'))).toBeNull();
    expect(await spotify.discography(id('nada'))).toBeNull();
  });
});

describe('discography', () => {
  it('reads every page', async () => {
    const list = await spotify.discography(id('costa'));
    expect(list?.partial).toBe(false);
    expect(list?.releases).toHaveLength(25);
  });

  it('keeps what it has when Spotify stops halfway', async () => {
    fake.state.failure = (path) =>
      path.endsWith('/albums') && requests('include_groups=single').length > 1
        ? { status: 429, headers: { 'retry-after': '30' } }
        : undefined;
    const list = await spotify.discography(id('costa'));
    expect(list?.partial).toBe(true);
    expect(list?.releases).toHaveLength(13);
  });
});

describe('failures', () => {
  it('asks for one token, and for another when it expires', async () => {
    await Promise.all([spotify.search(query), spotify.artist(id('costa'))]);
    expect(requests('/api/token')).toHaveLength(1);
    fake.state.token = 'token-2';
    await spotify.search(query);
    expect(requests('/api/token')).toHaveLength(2);
  });

  it('gives up if the new token does not work either', async () => {
    fake.state.failure = (path) => (path === '/v1/search' ? { status: 401 } : undefined);
    await expect(spotify.search(query)).rejects.toThrow(ProviderDown);
    expect(requests('/search')).toHaveLength(2);
  });

  it('stops asking until the wait of a 429 is over', async () => {
    fake.state.failure = (path) =>
      path === '/v1/search' ? { status: 429, headers: { 'retry-after': '30' } } : undefined;
    await expect(spotify.search(query)).rejects.toThrow(ProviderDown);
    fake.state.failure = () => undefined;
    await expect(spotify.search(query)).rejects.toThrow('paused');
    expect(requests('/search')).toHaveLength(1);

    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 31_000);
    await expect(spotify.search(query)).resolves.toBeDefined();
    vi.restoreAllMocks();
  });

  it('warns about Premium with a 403', async () => {
    fake.state.failure = (path) => (path === '/v1/search' ? { status: 403 } : undefined);
    await expect(spotify.search(query)).rejects.toThrow(ProviderDown);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('Premium'));
  });

  it('does not wait forever', async () => {
    fake.state.failure = () => 'hang';
    await expect(create({ timeoutMs: 100 }).search(query)).rejects.toThrow('no answer');
  });

  it('says so without credentials, and asks nothing', async () => {
    await expect(create({ clientId: undefined }).search(query)).rejects.toThrow('credentials');
    expect(fake.state.requests).toEqual([]);
  });
});
