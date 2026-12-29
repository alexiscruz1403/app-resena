import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/*
 * MusicBrainz and Cover Art Archive with the shape of the real answers and invented names. They are
 * not the ones of the fake Spotify, so a test can tell where a text comes from. One file without
 * dependencies, because the end-to-end tests also run it in a container.
 */

/** Only these: a device cannot keep the rest. By the id in the fake Spotify. */
const records = [
  { spotify: 'marea', title: 'Marea Propia', type: 'Album', date: '2022-03-04', tracks: 12 },
  { spotify: 'mareasingle', title: 'Marea Sola', type: 'Single', date: '2022-01-10', tracks: 1 },
  { spotify: 'madera', title: 'Madera Propia', type: 'Album', date: '2024-08-09', tracks: 10 },
].map((record, n) => ({ ...record, spotify: record.spotify.padEnd(22, '0'), n }));
type Record = (typeof records)[number];

const uuid = (kind: number, n: number) =>
  `${String(kind).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const editionId = ({ n }: Record) => uuid(1, n);
const groupId = ({ n }: Record) => uuid(2, n);
/** The song of the single is the first one of the album. */
const recordingId = ({ n }: Record, track: number) => uuid(3, (n === 1 ? 0 : n) * 100 + track);
const creditOf = ({ n }: Record) => [
  { artist: { id: uuid(4, n === 2 ? 1 : 0), name: n === 2 ? 'Vera Propia' : 'Costa Propia' } },
];

/** One gray pixel. */
const COVER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==',
  'base64',
);

export async function createFakeMusicBrainz(port = 0, host = '127.0.0.1') {
  const state = {
    /** Where the cover is. The real one also redirects. */
    coverAt: '/cover.png',
    coverType: 'image/png',
    cover: COVER,
    requests: [] as string[],
  };

  const answer = (url: URL): unknown => {
    const path = url.pathname.replace('/ws/2', '');
    if (path === '/url') {
      const resource = url.searchParams.get('resource') ?? '';
      const record = records.find(({ spotify }) => resource.endsWith(`/album/${spotify}`));
      return record && { relations: [{ release: { id: editionId(record) } }] };
    }
    const [, kind, id] = /^\/(release|release-group)\/([\w-]+)$/.exec(path) ?? [];
    if (kind === 'release') {
      const record = records.find((one) => editionId(one) === id);
      return (
        record && {
          id,
          'release-group': { id: groupId(record) },
          media: [
            {
              'track-count': record.tracks,
              tracks: Array.from({ length: record.tracks }, (_, i) => {
                const title = `Canción ${i + 1}`;
                return {
                  title,
                  recording: { id: recordingId(record, i + 1), title, length: 180_000 },
                  'artist-credit': creditOf(record),
                };
              }),
            },
          ],
        }
      );
    }
    const record = records.find((one) => groupId(one) === id);
    return (
      record && {
        id,
        title: record.title,
        'primary-type': record.type,
        'first-release-date': record.date,
        'artist-credit': creditOf(record),
        genres: [{ name: 'indie rock', count: 3 }],
      }
    );
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://x');
    state.requests.push(url.pathname);
    if (url.pathname.endsWith('/front-250')) {
      response.writeHead(307, { location: state.coverAt }).end();
      return;
    }
    if (url.pathname === '/cover.png') {
      response.writeHead(200, { 'content-type': state.coverType }).end(state.cover);
      return;
    }
    const body = answer(url);
    response.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body ?? { error: 'Not Found' }));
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

if (process.argv[1]?.endsWith('musicbrainz.ts')) {
  await createFakeMusicBrainz(Number(process.env['PORT'] ?? 8080), '0.0.0.0');
}
