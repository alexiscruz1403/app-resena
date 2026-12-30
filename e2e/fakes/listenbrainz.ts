import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/*
 * The two addresses of ListenBrainz with similar artists, with the shape of the real answers. The
 * ids are the ones of the artists of the fake MusicBrainz. One file without dependencies, because
 * the end-to-end tests also run it in a container.
 */

const mbid = (n: number) => `00000004-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** Every one of the first artists has the same similar ones. */
const known = [mbid(0), mbid(1), mbid(2)];
const similar = Array.from({ length: 14 }, (_, n) => mbid(100 + n));

export async function createFakeListenBrainz(port = 0, host = '127.0.0.1') {
  const state = {
    requests: [] as string[],
    /** Which of the two addresses gets a 503. */
    down: [] as ('labs' | 'api')[],
  };

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://x');
    state.requests.push(url.pathname);
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    if (url.pathname === '/similar-artists/json') {
      if (state.down.includes('labs')) return send(503, {});
      const from = url.searchParams.get('artist_mbids') ?? '';
      if (!known.includes(from)) return send(200, []);
      return send(
        200,
        similar.map((artist_mbid, n) => ({ artist_mbid, score: 1400 - n * 100 })),
      );
    }
    const [, from] = /^\/1\/lb-radio\/artist\/([\w-]+)$/.exec(url.pathname) ?? [];
    if (from) {
      if (state.down.includes('api')) return send(503, {});
      const found = known.includes(from) ? [from, ...similar] : [];
      return send(200, Object.fromEntries(found.map((id) => [id, [{ similar_artist_mbid: id }]])));
    }
    return send(404, {});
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

if (process.argv[1]?.endsWith('listenbrainz.ts')) {
  await createFakeListenBrainz(Number(process.env['PORT'] ?? 8080), '0.0.0.0');
}
