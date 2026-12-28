import {
  type Discografia,
  DISCOS_POR_PAGINA,
  normalizar,
  type TipoDisco,
  tituloBase,
} from '@vynlist/shared';
import type { DiscoDeArtista } from './providers/provider.js';

/** A record of the artist according to MusicBrainz. */
export interface DiscoConocido {
  titulo: string;
  tipo: TipoDisco;
  anio: number | null;
}

/** Spotify says "single" for some EPs, but it does not mix up an album with a single. */
const compatibles = (spotify: TipoDisco, conocido: TipoDisco) =>
  spotify === 'single' ? conocido === 'single' || conocido === 'ep' : conocido !== 'single';

/** Kind and original year from MusicBrainz, when it has a record with the same title. */
export function corregir(
  discos: readonly DiscoDeArtista[],
  conocidos: readonly DiscoConocido[],
): DiscoDeArtista[] {
  const porTitulo = new Map<string, DiscoConocido[]>();
  for (const conocido of conocidos) {
    const clave = normalizar(conocido.titulo);
    porTitulo.set(clave, [...(porTitulo.get(clave) ?? []), conocido]);
  }
  return discos.map((disco) => {
    const candidatos = (
      porTitulo.get(normalizar(disco.title)) ??
      porTitulo.get(tituloBase(disco.title)) ??
      []
    ).filter((conocido) => compatibles(disco.kind, conocido.tipo));
    // Two records with the same name: the closest in time.
    const [elegido] = candidatos.sort((a, b) => distancia(a, disco) - distancia(b, disco));
    return elegido ? { ...disco, kind: elegido.tipo, year: elegido.anio ?? disco.year } : disco;
  });
}

const distancia = (conocido: DiscoConocido, disco: DiscoDeArtista) =>
  conocido.anio === null || disco.year === null
    ? Number.MAX_SAFE_INTEGER
    : Math.abs(conocido.anio - disco.year);

/** Filters and pages over the whole list, so the counts are right from the first page. */
export function paginar(
  discos: readonly DiscoDeArtista[],
  tipo: TipoDisco | undefined,
  pagina: number,
): Pick<Discografia, 'counts' | 'page' | 'pages' | 'total' | 'releases'> {
  const cantidades = { all: discos.length, album: 0, ep: 0, single: 0, other: 0 };
  for (const disco of discos) cantidades[disco.kind]++;

  const filtrados = discos
    .filter((disco) => !tipo || disco.kind === tipo)
    .sort(
      (a, b) =>
        (b.year ?? 0) - (a.year ?? 0) ||
        b.fecha.localeCompare(a.fecha) ||
        a.title.localeCompare(b.title, 'es') ||
        a.id.localeCompare(b.id),
    );
  const paginas = Math.max(1, Math.ceil(filtrados.length / DISCOS_POR_PAGINA));
  const actual = Math.min(pagina, paginas);
  const inicio = (actual - 1) * DISCOS_POR_PAGINA;
  return {
    counts: cantidades,
    page: actual,
    pages: paginas,
    total: filtrados.length,
    releases: filtrados
      .slice(inicio, inicio + DISCOS_POR_PAGINA)
      .map(({ fecha: _fecha, ...disco }) => disco),
  };
}
