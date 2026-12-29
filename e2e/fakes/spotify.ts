import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/*
 * A Spotify with the shape of the real answers and invented names. Real ones would be a permanent
 * copy of its content, which its terms do not allow. It is one file without dependencies, because
 * the end-to-end tests also run it in a container.
 */

export const id = (name: string) => name.padEnd(22, '0');

interface Album {
  id: string;
  name: string;
  album_type: string;
  release_date: string;
  artist: string;
  tracks: number;
  cover?: boolean;
}

const artists = [
  { id: id('costa'), name: 'Costa Fantasma' },
  { id: id('vera'), name: 'Vera Molina' },
  // The only one with the same name in the fake MusicBrainz, as almost all the real ones.
  { id: id('nomada'), name: 'Nómada Sur' },
  // To recommend them: the fake ListenBrainz says they are similar to the ones above.
  ...Array.from({ length: 14 }, (_, n) => ({
    id: id(`afin${n}n`),
    name: `Banda Ajena ${n + 1}`,
  })),
  ...Array.from({ length: 12 }, (_, n) => ({
    id: id(`genero${n}n`),
    name: `Banda Lejana ${n + 1}`,
  })),
];

const albums: Album[] = [
  {
    id: id('marea'),
    name: 'Marea Baja',
    album_type: 'album',
    release_date: '2022-03-04',
    artist: id('costa'),
    tracks: 12,
  },
  {
    id: id('mareadeluxe'),
    name: 'Marea Baja (Deluxe)',
    album_type: 'album',
    release_date: '2023-03-03',
    artist: id('costa'),
    tracks: 60,
  },
  {
    id: id('mareasingle'),
    name: 'Marea Baja',
    album_type: 'single',
    release_date: '2022-01-10',
    artist: id('costa'),
    tracks: 1,
  },
  {
    id: id('arena'),
    name: 'Arena Fina',
    album_type: 'single',
    release_date: '2024-05-01',
    artist: id('costa'),
    tracks: 5,
  },
  {
    id: id('sintapa'),
    name: 'Demos del Garage',
    album_type: 'album',
    release_date: '2015',
    artist: id('costa'),
    tracks: 6,
    cover: false,
  },
  {
    id: id('madera'),
    name: 'Madera',
    album_type: 'album',
    release_date: '2024-08-09',
    artist: id('vera'),
    tracks: 10,
  },
  ...['Norte', 'Oeste', 'Este'].map((name, n) => ({
    id: id(name.toLowerCase()),
    name,
    album_type: 'album',
    release_date: `${2018 + n}-03-01`,
    artist: id('nomada'),
    tracks: 6,
  })),
  {
    id: id('oestesingle'),
    name: 'Oeste',
    album_type: 'single',
    release_date: '2018-12-01',
    artist: id('nomada'),
    tracks: 1,
  },
  ...Array.from({ length: 20 }, (_, n) => ({
    id: id(`suelto${n}n`),
    name: `Sencillo ${n + 1}`,
    album_type: 'single',
    release_date: `${2000 + n}-06-01`,
    artist: id('costa'),
    tracks: 1,
  })),
];

const images = (name: string) =>
  [640, 300, 64].map((width) => ({
    url: `https://i.scdn.co/image/${name}-${width}`,
    width,
    height: width,
  }));

const artistOf = (album: Album) => artists.find((a) => a.id === album.artist)!;
const summary = (album: Album) => ({
  id: album.id,
  name: album.name,
  album_type: album.album_type,
  total_tracks: album.tracks,
  release_date: album.release_date,
  images: album.cover === false ? [] : images(album.id),
  artists: [artistOf(album)],
});
/** The song 1 of the single is the song 1 of the album: same ISRC, another Spotify id. */
const isrcOf = (album: string, n: number) =>
  `XX${(album.startsWith('marea') ? 'MAREA' : album.replaceAll(/[^a-z]/g, '').toUpperCase()).slice(0, 5).padEnd(5, 'X')}${String(n).padStart(5, '0')}`;
const trackId = (album: string, n: number) => `${album.replace(/0+$/, '')}x${n}x`.padEnd(22, '0');
const tracks = (album: Album) =>
  Array.from({ length: album.tracks }, (_, i) => ({
    id: trackId(album.id, i + 1),
    name: `Texto de Spotify ${i + 1}`,
    disc_number: 1,
    track_number: i + 1,
    duration_ms: 180_000 + i * 1_000,
  }));

const page = <T>(items: T[], url: URL, defaultLimit: number) => {
  const limit = Number(url.searchParams.get('limit') ?? defaultLimit);
  const offset = Number(url.searchParams.get('offset') ?? 0);
  return {
    items: items.slice(offset, offset + limit),
    total: items.length,
    limit,
    offset,
    next: offset + limit < items.length ? 'more' : null,
  };
};

type Failure = { status: number; headers?: Record<string, string> } | 'hang' | undefined;

export async function createFakeSpotify(port = 0, host = '127.0.0.1') {
  const requests: string[] = [];
  const state = {
    requests,
    /** Decides whether a request fails. `hang` never answers. */
    failure: (_path: string): Failure => undefined,
    token: 'token-1',
  };

  const respond = (url: URL): unknown => {
    const path = url.pathname;
    if (path === '/v1/search') {
      const q = url.searchParams.get('q') ?? '';
      const filter = /artist:"([^"]*)"/.exec(q)?.[1]?.toLowerCase();
      const text = q
        .replace(/artist:"[^"]*"/, '')
        .trim()
        .toLowerCase();
      const type = url.searchParams.get('type') ?? '';
      const releases = albums.filter((album) => {
        const artist = artistOf(album).name.toLowerCase();
        return (
          `${album.name.toLowerCase()} ${artist}`.includes(text) &&
          (!filter || artist.includes(filter))
        );
      });
      return {
        ...(type.includes('album') && { albums: page(releases.map(summary), url, 5) }),
        ...(type.includes('artist') && {
          artists: page(
            artists
              .filter((a) => a.name.toLowerCase().includes(text))
              .map((a) => ({ ...a, images: images(a.id) })),
            url,
            5,
          ),
        }),
      };
    }
    if (path === '/v1/tracks') {
      const all = albums.flatMap((album) =>
        tracks(album).map((p) => ({
          ...p,
          external_ids: { isrc: isrcOf(album.id, p.track_number) },
        })),
      );
      return {
        tracks: (url.searchParams.get('ids') ?? '')
          .split(',')
          .map((request) => all.find((p) => p.id === request) ?? null),
      };
    }
    const [, kind, resource, sub] =
      /^\/v1\/(albums|artists)\/([^/]+)(?:\/(\w+))?$/.exec(path) ?? [];
    if (kind === 'albums') {
      const album = albums.find((a) => a.id === resource);
      if (!album) return undefined;
      if (sub === 'tracks') return page(tracks(album), url, 5);
      return {
        ...summary(album),
        external_ids: { upc: '0123456789012' },
        tracks: { ...page(tracks(album), new URL('http://x/?limit=50'), 50) },
      };
    }
    if (kind === 'artists') {
      const artist = artists.find((a) => a.id === resource);
      if (!artist) return undefined;
      if (sub === 'albums') {
        const group = url.searchParams.get('include_groups');
        const own = albums.filter(
          (album) => album.artist === artist.id && album.album_type === group,
        );
        return page(own.map(summary), url, 5);
      }
      return { ...artist, images: images(artist.id) };
    }
    return undefined;
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://x');
    requests.push(url.pathname + url.search);
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(JSON.stringify(body));
    };
    const failure = state.failure(url.pathname);
    if (failure === 'hang') return;
    if (failure) return send(failure.status, { error: {} }, failure.headers);
    if (url.pathname === '/api/token') {
      return send(200, { access_token: state.token, token_type: 'Bearer', expires_in: 3600 });
    }
    if (request.headers.authorization !== `Bearer ${state.token}`) return send(401, {});
    const limit = Number(url.searchParams.get('limit') ?? 0);
    const max = url.pathname.endsWith('/tracks') ? 50 : 10;
    if (limit > max) return send(400, { error: { message: 'Invalid limit' } });
    // The real one accepts several groups, but loses records.
    if (url.searchParams.get('include_groups')?.includes(',')) return send(400, { error: {} });
    const body = respond(url);
    return body === undefined ? send(404, { error: {} }) : send(200, body);
  });
  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  return {
    state,
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

if (process.argv[1]?.endsWith('spotify.ts')) {
  await createFakeSpotify(Number(process.env['PORT'] ?? 8080), '0.0.0.0');
}
