import type {
  Artista,
  Busqueda,
  Consulta,
  Disco,
  Discografia,
  ResumenDisco,
  TipoDisco,
} from '@vynlist/shared';
import { normalizar } from '@vynlist/shared';
import type { BaseLogger } from 'pino';
import type { Cola } from '../../jobs/queue.js';
import type { Cache } from '../../lib/cache.js';
import { corregir, type DiscoConocido, paginar } from './discografia.js';
import type { CatalogoPropio } from './propios.js';
import { ProveedorCaido, type ProveedorCatalogo } from './providers/provider.js';

const MINUTO = 60;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

/** Everything from Spotify is under `spotify:`, so it can be emptied at once (ADM-10). */
const claves = {
  busqueda: ({ q, kind, artist, offset }: Consulta) =>
    `spotify:2:buscar:${JSON.stringify([normalizar(q) || q, kind, artist?.toLowerCase() ?? '', offset])}`,
  recurso: (tipo: 'disco' | 'artista', id: string) => `spotify:2:${tipo}:${id}`,
  discografia: (id: string) => `spotify:2:discos:${id}`,
};

export const clavesMusicBrainz = {
  /** MusicBrainz does not know it: no need to ask again for a while. */
  sinCoincidencia: (tipo: 'disco' | 'artista', id: string) => `mb:1:sin:${tipo}:${id}`,
  discos: (id: string) => `mb:1:discos:${id}`,
};
export const DURACION_MUSICBRAINZ = 7 * DIA;

/** `hit` says whether what comes from Spotify was already in Redis. */
export interface Respuesta<T> {
  datos: T;
  hit: boolean;
}

export class Catalogo {
  readonly #proveedor: ProveedorCatalogo;
  readonly #propio: CatalogoPropio;
  readonly #cache: Cache;
  readonly #cola: Pick<Cola, 'completar'>;
  readonly #log: Pick<BaseLogger, 'warn'>;

  constructor(partes: {
    proveedor: ProveedorCatalogo;
    propio: CatalogoPropio;
    cache: Cache;
    cola: Pick<Cola, 'completar'>;
    log: Pick<BaseLogger, 'warn'>;
  }) {
    this.#proveedor = partes.proveedor;
    this.#propio = partes.propio;
    this.#cache = partes.cache;
    this.#cola = partes.cola;
    this.#log = partes.log;
  }

  async buscar(consulta: Consulta): Promise<Respuesta<Busqueda>> {
    const externo = await this.#intentar(() =>
      this.#cache.obtener(
        claves.busqueda(consulta),
        () => DIA,
        () => this.#proveedor.buscar(consulta),
      ),
    );
    if (!externo) {
      return { datos: { spotify: 'down', ...(await this.#propio.buscar(consulta)) }, hit: false };
    }
    const { valor, hit } = externo;
    return {
      datos: { spotify: 'ok', ...valor, releases: await this.#conDatos(valor.releases) },
      hit,
    };
  }

  /** Null when it does not exist. Throws ProveedorCaido when there is nothing to show. */
  async disco(id: string): Promise<Respuesta<Disco> | null> {
    const externo = await this.#intentar(() =>
      this.#cache.obtener(
        claves.recurso('disco', id),
        (disco) => (disco ? HORA : 5 * MINUTO),
        () => this.#proveedor.disco(id),
      ),
    );
    const reproductor = this.#proveedor.reproductor('disco', id);
    if (!externo) {
      const [propio, generos] = await Promise.all([
        this.#propio.disco(id),
        this.#propio.generosDeDisco(id),
      ]);
      if (!propio) throw new ProveedorCaido('nothing of our own to show');
      return {
        datos: { ...propio, spotify: 'down', genres: generos, player: reproductor },
        hit: false,
      };
    }
    const { valor: disco, hit } = externo;
    if (!disco) return null;
    const [datos, generos] = await Promise.all([
      this.#propio.datos([id]),
      this.#propio.generosDeDisco(id),
    ]);
    const conocido = datos.get(id);
    if (!conocido) {
      await this.#completar({
        tipo: 'disco',
        id,
        upc: disco.upc,
        artistas: disco.artists.flatMap((artista) => artista.id ?? []),
        pistas: disco.tracks.map((p) => ({
          id: p.id,
          disco: p.disc,
          numero: p.position,
          isrc: p.isrc,
        })),
      });
    }
    return {
      datos: { ...conDatos(disco, conocido), spotify: 'ok', genres: generos, player: reproductor },
      hit,
    };
  }

  async artista(id: string): Promise<Respuesta<Artista> | null> {
    const externo = await this.#intentar(() =>
      this.#cache.obtener(
        claves.recurso('artista', id),
        (artista) => (artista ? HORA : 5 * MINUTO),
        () => this.#proveedor.artista(id),
      ),
    );
    const reproductor = this.#proveedor.reproductor('artista', id);
    const generos = await this.#propio.generosDeArtista(id);
    if (!externo) {
      const propio = await this.#propio.artista(id);
      if (!propio) throw new ProveedorCaido('nothing of our own to show');
      return {
        datos: { ...propio, spotify: 'down', genres: generos, player: reproductor },
        hit: false,
      };
    }
    const { valor: artista, hit } = externo;
    if (!artista) return null;
    if ((await this.#cache.leer(clavesMusicBrainz.discos(id))) === undefined) {
      await this.#completar({ tipo: 'artista', id });
    }
    return { datos: { ...artista, spotify: 'ok', genres: generos, player: reproductor }, hit };
  }

  async discografia(
    id: string,
    tipo: TipoDisco | undefined,
    pagina: number,
  ): Promise<Respuesta<Discografia> | null> {
    const externo = await this.#intentar(() =>
      this.#cache.obtener(
        claves.discografia(id),
        (lista) => (lista && !lista.parcial ? DIA : 5 * MINUTO),
        () => this.#proveedor.discografia(id),
      ),
    );
    if (!externo) {
      const discos = await this.#propio.discosDe(id);
      if (discos.length === 0) throw new ProveedorCaido('nothing of our own to show');
      return {
        datos: { spotify: 'down', partial: true, ...paginar(discos, tipo, pagina) },
        hit: false,
      };
    }
    const { valor: lista, hit } = externo;
    if (!lista) return null;
    const conocidos = await this.#cache.leer<DiscoConocido[]>(clavesMusicBrainz.discos(id));
    // What is already registered was matched by its identifiers, so it goes over the title.
    const discos = await this.#conDatos(corregir(lista.discos, conocidos ?? []));
    return {
      datos: { spotify: 'ok', partial: lista.parcial, ...paginar(discos, tipo, pagina) },
      hit,
    };
  }

  async #completar(trabajo: Parameters<Cola['completar']>[0]): Promise<void> {
    const sin = clavesMusicBrainz.sinCoincidencia(trabajo.tipo, trabajo.id);
    if ((await this.#cache.leer(sin)) === undefined) await this.#cola.completar(trabajo);
  }

  async #conDatos<T extends ResumenDisco>(discos: T[]): Promise<T[]> {
    const datos = await this.#propio.datos(discos.map((disco) => disco.id));
    return discos.map((disco) => conDatos(disco, datos.get(disco.id)));
  }

  /** Undefined when Spotify is down. */
  async #intentar<T>(pedir: () => Promise<T>): Promise<T | undefined> {
    try {
      return await pedir();
    } catch (error) {
      if (!(error instanceof ProveedorCaido)) throw error;
      this.#log.warn({ motivo: error.message }, 'spotify is not answering');
      return undefined;
    }
  }
}

/** The year of Spotify can be the one of a reissue, and some of its singles are EPs. */
function conDatos<T extends ResumenDisco>(
  disco: T,
  conocido: { tipo: TipoDisco; anio: number | null } | undefined,
): T {
  return conocido ? { ...disco, kind: conocido.tipo, year: conocido.anio ?? disco.year } : disco;
}
