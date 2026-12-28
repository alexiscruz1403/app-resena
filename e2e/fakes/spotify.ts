import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

/*
 * A Spotify with the shape of the real answers and invented names. Real ones would be a permanent
 * copy of its content, which its terms do not allow. It is one file without dependencies, because
 * the end-to-end tests also run it in a container.
 */

export const id = (nombre: string) => nombre.padEnd(22, '0');

interface Album {
  id: string;
  name: string;
  album_type: string;
  release_date: string;
  artista: string;
  pistas: number;
  portada?: boolean;
}

const artistas = [
  { id: id('costa'), name: 'Costa Fantasma' },
  { id: id('vera'), name: 'Vera Molina' },
];

const albumes: Album[] = [
  {
    id: id('marea'),
    name: 'Marea Baja',
    album_type: 'album',
    release_date: '2022-03-04',
    artista: id('costa'),
    pistas: 12,
  },
  {
    id: id('mareadeluxe'),
    name: 'Marea Baja (Deluxe)',
    album_type: 'album',
    release_date: '2023-03-03',
    artista: id('costa'),
    pistas: 60,
  },
  {
    id: id('mareasingle'),
    name: 'Marea Baja',
    album_type: 'single',
    release_date: '2022-01-10',
    artista: id('costa'),
    pistas: 1,
  },
  {
    id: id('arena'),
    name: 'Arena Fina',
    album_type: 'single',
    release_date: '2024-05-01',
    artista: id('costa'),
    pistas: 5,
  },
  {
    id: id('sintapa'),
    name: 'Demos del Garage',
    album_type: 'album',
    release_date: '2015',
    artista: id('costa'),
    pistas: 6,
    portada: false,
  },
  {
    id: id('madera'),
    name: 'Madera',
    album_type: 'album',
    release_date: '2024-08-09',
    artista: id('vera'),
    pistas: 10,
  },
  ...Array.from({ length: 20 }, (_, n) => ({
    id: id(`suelto${n}n`),
    name: `Sencillo ${n + 1}`,
    album_type: 'single',
    release_date: `${2000 + n}-06-01`,
    artista: id('costa'),
    pistas: 1,
  })),
];

const imagenes = (nombre: string) =>
  [640, 300, 64].map((width) => ({
    url: `https://i.scdn.co/image/${nombre}-${width}`,
    width,
    height: width,
  }));

const artistaDe = (album: Album) => artistas.find((a) => a.id === album.artista)!;
const resumen = (album: Album) => ({
  id: album.id,
  name: album.name,
  album_type: album.album_type,
  total_tracks: album.pistas,
  release_date: album.release_date,
  images: album.portada === false ? [] : imagenes(album.id),
  artists: [artistaDe(album)],
});
/** The song 1 of the single is the song 1 of the album: same ISRC, another Spotify id. */
const isrcDe = (album: string, n: number) =>
  `XX${(album.startsWith('marea') ? 'MAREA' : album.replaceAll(/[^a-z]/g, '').toUpperCase()).slice(0, 5).padEnd(5, 'X')}${String(n).padStart(5, '0')}`;
const idPista = (album: string, n: number) => `${album.replace(/0+$/, '')}x${n}x`.padEnd(22, '0');
const pistas = (album: Album) =>
  Array.from({ length: album.pistas }, (_, i) => ({
    id: idPista(album.id, i + 1),
    name: `Texto de Spotify ${i + 1}`,
    disc_number: 1,
    track_number: i + 1,
    duration_ms: 180_000 + i * 1_000,
  }));

const pagina = <T>(items: T[], url: URL, limitePorDefecto: number) => {
  const limit = Number(url.searchParams.get('limit') ?? limitePorDefecto);
  const offset = Number(url.searchParams.get('offset') ?? 0);
  return {
    items: items.slice(offset, offset + limit),
    total: items.length,
    limit,
    offset,
    next: offset + limit < items.length ? 'more' : null,
  };
};

type Falla = { status: number; headers?: Record<string, string> } | 'cuelga' | undefined;

export async function crearSpotifySimulado(port = 0, host = '127.0.0.1') {
  const pedidos: string[] = [];
  const estado = {
    pedidos,
    /** Decides whether a request fails. `cuelga` never answers. */
    falla: (_ruta: string): Falla => undefined,
    token: 'token-1',
  };

  const responder = (url: URL): unknown => {
    const ruta = url.pathname;
    if (ruta === '/v1/search') {
      const q = url.searchParams.get('q') ?? '';
      const filtro = /artist:"([^"]*)"/.exec(q)?.[1]?.toLowerCase();
      const texto = q
        .replace(/artist:"[^"]*"/, '')
        .trim()
        .toLowerCase();
      const type = url.searchParams.get('type') ?? '';
      const discos = albumes.filter((album) => {
        const artista = artistaDe(album).name.toLowerCase();
        return (
          `${album.name.toLowerCase()} ${artista}`.includes(texto) &&
          (!filtro || artista.includes(filtro))
        );
      });
      return {
        ...(type.includes('album') && { albums: pagina(discos.map(resumen), url, 5) }),
        ...(type.includes('artist') && {
          artists: pagina(
            artistas
              .filter((a) => a.name.toLowerCase().includes(texto))
              .map((a) => ({ ...a, images: imagenes(a.id) })),
            url,
            5,
          ),
        }),
      };
    }
    if (ruta === '/v1/tracks') {
      const todas = albumes.flatMap((album) =>
        pistas(album).map((p) => ({
          ...p,
          external_ids: { isrc: isrcDe(album.id, p.track_number) },
        })),
      );
      return {
        tracks: (url.searchParams.get('ids') ?? '')
          .split(',')
          .map((pedido) => todas.find((p) => p.id === pedido) ?? null),
      };
    }
    const [, tipo, recurso, sub] = /^\/v1\/(albums|artists)\/([^/]+)(?:\/(\w+))?$/.exec(ruta) ?? [];
    if (tipo === 'albums') {
      const album = albumes.find((a) => a.id === recurso);
      if (!album) return undefined;
      if (sub === 'tracks') return pagina(pistas(album), url, 5);
      return {
        ...resumen(album),
        external_ids: { upc: '0123456789012' },
        tracks: { ...pagina(pistas(album), new URL('http://x/?limit=50'), 50) },
      };
    }
    if (tipo === 'artists') {
      const artista = artistas.find((a) => a.id === recurso);
      if (!artista) return undefined;
      if (sub === 'albums') {
        const grupo = url.searchParams.get('include_groups');
        const suyos = albumes.filter(
          (album) => album.artista === artista.id && album.album_type === grupo,
        );
        return pagina(suyos.map(resumen), url, 5);
      }
      return { ...artista, images: imagenes(artista.id) };
    }
    return undefined;
  };

  const servidor = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://x');
    pedidos.push(url.pathname + url.search);
    const enviar = (status: number, cuerpo: unknown, headers: Record<string, string> = {}) => {
      response.writeHead(status, { 'content-type': 'application/json', ...headers });
      response.end(JSON.stringify(cuerpo));
    };
    const falla = estado.falla(url.pathname);
    if (falla === 'cuelga') return;
    if (falla) return enviar(falla.status, { error: {} }, falla.headers);
    if (url.pathname === '/api/token') {
      return enviar(200, { access_token: estado.token, token_type: 'Bearer', expires_in: 3600 });
    }
    if (request.headers.authorization !== `Bearer ${estado.token}`) return enviar(401, {});
    const limite = Number(url.searchParams.get('limit') ?? 0);
    const maximo = url.pathname.endsWith('/tracks') ? 50 : 10;
    if (limite > maximo) return enviar(400, { error: { message: 'Invalid limit' } });
    // The real one accepts several groups, but loses records.
    if (url.searchParams.get('include_groups')?.includes(',')) return enviar(400, { error: {} });
    const cuerpo = responder(url);
    return cuerpo === undefined ? enviar(404, { error: {} }) : enviar(200, cuerpo);
  });
  await new Promise<void>((listo) => servidor.listen(port, host, listo));
  return {
    estado,
    url: `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`,
    cerrar: () => {
      servidor.closeAllConnections();
      return new Promise((listo) => servidor.close(listo));
    },
  };
}

if (process.argv[1]?.endsWith('spotify.ts')) {
  await crearSpotifySimulado(Number(process.env['PORT'] ?? 8080), '0.0.0.0');
}
