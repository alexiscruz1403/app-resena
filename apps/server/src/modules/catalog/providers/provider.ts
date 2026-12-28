import type { Consulta, Pista, Reproductor, ResumenArtista, ResumenDisco } from '@vynlist/shared';

export interface PistaExterna extends Pista {
  id: string;
  isrc: string | null;
}

export interface DiscoExterno extends ResumenDisco {
  upc: string | null;
  tracks: PistaExterna[];
}

export interface DiscoDeArtista extends ResumenDisco {
  /** `2001`, `2001-07` or `2001-07-24`: only to sort. */
  fecha: string;
}

export interface ResultadoBusqueda {
  artists: ResumenArtista[];
  releases: ResumenDisco[];
  nextOffset: number | null;
}

/** No module calls an external API on its own: they all use this (SPEC 6.3). */
export interface ProveedorCatalogo {
  readonly id: 'spotify' | 'itunes';
  buscar(consulta: Consulta): Promise<ResultadoBusqueda>;
  /** Null when it does not exist. */
  disco(idExterno: string): Promise<DiscoExterno | null>;
  artista(idExterno: string): Promise<ResumenArtista | null>;
  /** Every record of the artist. `parcial` when the provider stopped answering halfway. */
  discografia(idExterno: string): Promise<{ parcial: boolean; discos: DiscoDeArtista[] } | null>;
  reproductor(tipo: 'disco' | 'artista', idExterno: string): Reproductor;
}

/** The provider cannot answer now. The app goes on with its own data. */
export class ProveedorCaido extends Error {
  override readonly name = 'ProveedorCaido';
}
