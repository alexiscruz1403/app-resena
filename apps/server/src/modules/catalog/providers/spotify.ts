import type { Consulta, ResumenArtista, ResumenDisco } from '@vynlist/shared';
import type { FastifyBaseLogger } from 'fastify';
import {
  type DiscoDeArtista,
  type DiscoExterno,
  ProveedorCaido,
  type ProveedorCatalogo,
  type ResultadoBusqueda,
} from './provider.js';

const TIMEOUT_MS = 5_000;
/** The most Spotify gives per page in a search or a discography. */
const POR_PAGINA = 10;
const LOTE_PISTAS = 50;
const SIMULTANEOS = 4;
const MERCADO = 'AR';
/** One request each: when they go together, Spotify leaves records out of some pages. */
const GRUPOS = ['album', 'single', 'compilation'] as const;
/** In a search for everything, a few artists first and then the records. */
const ARTISTAS_EN_TODO = 3;
/** Spotify cannot filter albums from singles: more pages are read until there is enough to show. */
const PAGINAS_POR_BUSQUEDA = 3;
const RESULTADOS_SUFICIENTES = 5;
const ULTIMO_DESDE = 990;

interface Imagen {
  url: string;
  width: number | null;
}
interface ArtistaApi {
  id: string;
  name: string;
  images?: Imagen[];
}
interface AlbumApi {
  id: string;
  name: string;
  album_type: string;
  total_tracks: number;
  release_date?: string;
  images?: Imagen[];
  artists: ArtistaApi[];
}
interface PistaApi {
  id: string;
  name: string;
  disc_number: number;
  track_number: number;
  duration_ms: number;
}
interface Pagina<T> {
  items: (T | null)[];
  next: string | null;
  total: number;
}
interface AlbumCompleto extends AlbumApi {
  external_ids?: { upc?: string };
  tracks: Pagina<PistaApi>;
}

interface Opciones {
  apiUrl: string;
  accountsUrl: string;
  clientId: string | undefined;
  clientSecret: string | undefined;
  log: Pick<FastifyBaseLogger, 'warn'>;
  timeoutMs?: number;
}

const presente = <T>(valor: T | null | undefined): valor is T => valor != null;

/** Covers are shown small: the smallest one that still looks sharp at 150 px on a phone. */
function elegirImagen(imagenes: Imagen[] | undefined): string | null {
  const ordenadas = [...(imagenes ?? [])].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (ordenadas.find((i) => (i.width ?? 0) >= 300) ?? ordenadas.at(-1))?.url ?? null;
}

function aResumen(album: AlbumApi): ResumenDisco {
  const anio = Number(album.release_date?.slice(0, 4));
  return {
    id: album.id,
    title: album.name,
    artists: album.artists.map(({ id, name }) => ({ id, name })),
    kind: album.album_type === 'single' ? 'single' : 'album',
    // Spotify sends 0000 when it does not know the date.
    year: anio > 0 ? anio : null,
    trackCount: album.total_tracks,
    cover: elegirImagen(album.images),
  };
}

const aArtista = (artista: ArtistaApi): ResumenArtista => ({
  id: artista.id,
  name: artista.name,
  image: elegirImagen(artista.images),
});

/** Client Credentials flow: the key and the token never leave the server. */
export class Spotify implements ProveedorCatalogo {
  readonly id = 'spotify';
  readonly #opciones: Opciones;
  #token: { valor: string; vence: number } | undefined;
  #pidiendoToken: Promise<string> | undefined;
  #pausaHasta = 0;

  constructor(opciones: Opciones) {
    this.#opciones = opciones;
  }

  async buscar({
    q,
    kind: tipo,
    artist: artista,
    offset: desde,
  }: Consulta): Promise<ResultadoBusqueda> {
    // A quote would close the filter.
    const filtro = artista ? ` artist:"${artista.replaceAll('"', ' ').trim()}"` : '';
    const pagina = (type: string, offset: number) =>
      this.#pedir<{ albums?: Pagina<AlbumApi>; artists?: Pagina<ArtistaApi> }>('/search', {
        q: type === 'artist' ? q : q + filtro,
        type,
        offset,
        limit: POR_PAGINA,
      });

    if (tipo === 'artists') {
      const respuesta = await pagina('artist', desde);
      return {
        artists: (respuesta?.artists?.items ?? []).filter(presente).map(aArtista),
        releases: [],
        nextOffset: this.#siguiente(respuesta?.artists, desde),
      };
    }

    // With an artist filter, a list of other artists only gets in the way.
    const conArtistas = tipo === 'all' && desde === 0 && !artista;
    const discos: ResumenDisco[] = [];
    let artistas: ResumenArtista[] = [];
    let siguiente: number | null = desde;
    for (let leidas = 0; leidas < PAGINAS_POR_BUSQUEDA && siguiente !== null; leidas++) {
      const inicio: number = siguiente;
      const respuesta = await pagina(
        conArtistas && leidas === 0 ? 'album,artist' : 'album',
        inicio,
      );
      if (respuesta?.artists) {
        artistas = respuesta.artists.items
          .filter(presente)
          .slice(0, ARTISTAS_EN_TODO)
          .map(aArtista);
      }
      for (const disco of (respuesta?.albums?.items ?? []).filter(presente).map(aResumen)) {
        const sirve = tipo === 'all' || (disco.kind === 'single') === (tipo === 'singles');
        if (sirve) discos.push(disco);
      }
      siguiente = this.#siguiente(respuesta?.albums, inicio);
      if (tipo === 'all' || discos.length >= RESULTADOS_SUFICIENTES) break;
    }
    return { artists: artistas, releases: discos, nextOffset: siguiente };
  }

  async disco(id: string): Promise<DiscoExterno | null> {
    const album = await this.#pedir<AlbumCompleto>(`/albums/${id}`);
    if (!album) return null;
    const pistas = album.tracks.items.filter(presente);
    const resto = await this.#paginas<PistaApi>(
      `/albums/${id}/tracks`,
      album.tracks.items.length,
      album.tracks.total,
      LOTE_PISTAS,
    );
    // A record with songs missing would look complete.
    if (resto.fallo) throw resto.fallo;
    pistas.push(...resto.items);

    const isrc = await this.#isrc(pistas.map((pista) => pista.id));
    return {
      ...aResumen(album),
      upc: album.external_ids?.upc ?? null,
      tracks: pistas.map((pista) => ({
        id: pista.id,
        disc: pista.disc_number,
        position: pista.track_number,
        title: pista.name,
        durationMs: pista.duration_ms,
        isrc: isrc.get(pista.id) ?? null,
      })),
    };
  }

  async artista(id: string): Promise<ResumenArtista | null> {
    const artista = await this.#pedir<ArtistaApi>(`/artists/${id}`);
    return artista && aArtista(artista);
  }

  async discografia(id: string) {
    const ruta = `/artists/${id}/albums`;
    const discos = new Map<string, DiscoDeArtista>();
    let parcial = false;
    for (const include_groups of GRUPOS) {
      let albumes: AlbumApi[];
      try {
        const primera = await this.#pedir<Pagina<AlbumApi>>(ruta, {
          include_groups,
          limit: POR_PAGINA,
        });
        if (!primera) return null;
        const resto = await this.#paginas<AlbumApi>(
          ruta,
          primera.items.length,
          primera.total,
          POR_PAGINA,
          { include_groups },
        );
        albumes = [...primera.items.filter(presente), ...resto.items];
        if (resto.fallo) parcial = true;
      } catch (error) {
        if (!(error instanceof ProveedorCaido) || discos.size === 0) throw error;
        parcial = true;
        break;
      }
      for (const album of albumes) {
        discos.set(album.id, { ...aResumen(album), fecha: album.release_date ?? '' });
      }
    }
    return { parcial, discos: [...discos.values()] };
  }

  reproductor(tipo: 'disco' | 'artista', id: string) {
    return tipo === 'disco'
      ? {
          embedUrl: `https://open.spotify.com/embed/album/${id}`,
          url: `https://open.spotify.com/album/${id}`,
        }
      : { embedUrl: null, url: `https://open.spotify.com/artist/${id}` };
  }

  #siguiente(pagina: Pagina<unknown> | undefined, desde: number): number | null {
    const proximo = desde + POR_PAGINA;
    return pagina?.next && proximo <= ULTIMO_DESDE ? proximo : null;
  }

  /** The rest of a list, a few pages at a time. After a failure it keeps what it already has. */
  async #paginas<T>(
    ruta: string,
    desde: number,
    total: number,
    limit: number,
    parametros: Record<string, string> = {},
  ): Promise<{ items: T[]; fallo: ProveedorCaido | undefined }> {
    const items: T[] = [];
    // An empty first page with a total would never move forward.
    if (desde === 0) return { items, fallo: undefined };
    const inicios: number[] = [];
    for (let offset = desde; offset < total; offset += limit) inicios.push(offset);
    while (inicios.length > 0) {
      const tanda = await Promise.allSettled(
        inicios
          .splice(0, SIMULTANEOS)
          .map((offset) => this.#pedir<Pagina<T>>(ruta, { ...parametros, limit, offset })),
      );
      let fallo: ProveedorCaido | undefined;
      for (const respuesta of tanda) {
        if (respuesta.status === 'fulfilled') {
          items.push(...(respuesta.value?.items ?? []).filter(presente));
        } else if (respuesta.reason instanceof ProveedorCaido) fallo = respuesta.reason;
        else throw respuesta.reason;
      }
      if (fallo) return { items, fallo };
    }
    return { items, fallo: undefined };
  }

  /** Without the ISRC the record is still useful, so a failure here does not stop it. */
  async #isrc(ids: string[]): Promise<Map<string, string>> {
    const resultado = new Map<string, string>();
    try {
      for (let i = 0; i < ids.length; i += LOTE_PISTAS) {
        const respuesta = await this.#pedir<{
          tracks: ({ external_ids?: { isrc?: string } } | null)[];
        }>('/tracks', { ids: ids.slice(i, i + LOTE_PISTAS).join(',') });
        // One slot per requested id, in order. The id inside can be another one.
        respuesta?.tracks.forEach((pista, n) => {
          const id = ids[i + n];
          const isrc = pista?.external_ids?.isrc;
          if (id && isrc) resultado.set(id, isrc.replaceAll('-', '').toUpperCase());
        });
      }
    } catch (error) {
      if (!(error instanceof ProveedorCaido)) throw error;
      this.#opciones.log.warn({ motivo: error.message }, 'spotify did not give the ISRC');
    }
    return resultado;
  }

  /** Null for a 404. Anything else that is not an answer is a ProveedorCaido. */
  async #pedir<T>(ruta: string, parametros: Record<string, string | number> = {}) {
    const url = new URL(this.#opciones.apiUrl + ruta);
    url.searchParams.set('market', MERCADO);
    for (const [clave, valor] of Object.entries(parametros)) {
      url.searchParams.set(clave, String(valor));
    }
    for (let intento = 0; ; intento++) {
      const espera = this.#pausaHasta - Date.now();
      if (espera > 0) throw new ProveedorCaido(`paused for ${Math.ceil(espera / 1000)} s`);
      const token = await this.#obtenerToken();
      const respuesta = await this.#fetch(url, { headers: { authorization: `Bearer ${token}` } });
      if (respuesta.ok) return this.#json<T>(respuesta);
      await respuesta.body?.cancel();
      if (respuesta.status === 404) return null;
      if (respuesta.status === 401 && intento === 0) {
        // Several requests can fail with the same token: only the first one drops it.
        if (this.#token?.valor === token) this.#token = undefined;
        continue;
      }
      if (respuesta.status === 429) this.#pausar(respuesta);
      if (respuesta.status === 403) {
        this.#opciones.log.warn('spotify answered 403: check that the owner still has Premium');
      }
      throw new ProveedorCaido(`status ${respuesta.status}`);
    }
  }

  #pausar(respuesta: Response): void {
    const segundos = Number(respuesta.headers.get('retry-after')) || 5;
    this.#pausaHasta = Math.max(this.#pausaHasta, Date.now() + segundos * 1000);
    this.#opciones.log.warn({ segundos }, 'spotify asked to wait');
  }

  async #obtenerToken(): Promise<string> {
    if (this.#token && this.#token.vence > Date.now()) return this.#token.valor;
    this.#pidiendoToken ??= this.#pedirToken().finally(() => (this.#pidiendoToken = undefined));
    return this.#pidiendoToken;
  }

  async #pedirToken(): Promise<string> {
    const { clientId, clientSecret, accountsUrl } = this.#opciones;
    if (!clientId || !clientSecret) throw new ProveedorCaido('missing credentials');
    const respuesta = await this.#fetch(new URL(`${accountsUrl}/api/token`), {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      },
      body: new URLSearchParams({ grant_type: 'client_credentials' }),
    });
    if (!respuesta.ok) {
      await respuesta.body?.cancel();
      if (respuesta.status === 429) this.#pausar(respuesta);
      throw new ProveedorCaido(`token status ${respuesta.status}`);
    }
    const datos = await this.#json<{ access_token: string; expires_in: number }>(respuesta);
    // A minute early, so it never expires on the way.
    this.#token = {
      valor: datos.access_token,
      vence: Date.now() + (datos.expires_in - 60) * 1000,
    };
    return datos.access_token;
  }

  async #fetch(url: URL, init: RequestInit): Promise<Response> {
    try {
      const signal = AbortSignal.timeout(this.#opciones.timeoutMs ?? TIMEOUT_MS);
      return await fetch(url, { ...init, signal });
    } catch (error) {
      throw new ProveedorCaido('no answer', { cause: error });
    }
  }

  async #json<T>(respuesta: Response): Promise<T> {
    try {
      return (await respuesta.json()) as T;
    } catch (error) {
      throw new ProveedorCaido('unreadable answer', { cause: error });
    }
  }
}
