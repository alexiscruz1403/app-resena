import type { ResumenDisco } from './catalogo.js';

const EDICION =
  /\b(deluxe|expanded|extended|remaster(ed)?|remasterizad[oa]|anniversary|aniversario|edition|edici[oó]n|versi[oó]n|bonus|special|live|en vivo|ao vivo|unplugged|ac[uú]stico|acoustic|demos?|remix(es|ed)?|mono|stereo|explicit|clean|reissue|super)\b/i;

/** The title without what tells one edition from another, to compare records. */
export function tituloBase(titulo: string): string {
  const sinEdicion = titulo
    .replace(/\s*[([]([^)\]]*)[)\]]/g, (todo, dentro: string) => (EDICION.test(dentro) ? '' : todo))
    .replace(/\s+[-–—]\s+([^-–—]*)$/, (todo, final: string) => (EDICION.test(final) ? '' : todo));
  return normalizar(sinEdicion) || normalizar(titulo) || titulo.trim().toLowerCase();
}

/** Ignores case, accents and punctuation. Keeps the letters of every alphabet. */
export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export interface GrupoVersiones {
  principal: ResumenDisco;
  /** Every version, the main one included. Empty when there is only one. */
  versiones: ResumenDisco[];
}

/**
 * Puts the editions of a record together and keeps the order of the search. A single and an album
 * with the same name are different records, so the kind counts too.
 */
export function agruparVersiones(discos: readonly ResumenDisco[]): GrupoVersiones[] {
  const grupos = new Map<string, Map<string, ResumenDisco>>();
  for (const disco of discos) {
    const artista = disco.artistas[0];
    const clave = [
      artista?.id ?? normalizar(artista?.nombre ?? ''),
      disco.tipo === 'album' ? 'album' : 'corto',
      tituloBase(disco.titulo),
    ].join('|');
    const grupo = grupos.get(clave) ?? new Map<string, ResumenDisco>();
    // Two pages of results can repeat a record.
    if (!grupo.has(disco.id)) grupo.set(disco.id, disco);
    grupos.set(clave, grupo);
  }
  return [...grupos.values()].map((grupo) => {
    const versiones = [...grupo.values()];
    return { principal: versiones[0]!, versiones: versiones.length > 1 ? versiones : [] };
  });
}
