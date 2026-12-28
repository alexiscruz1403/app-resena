import type { ResumenDisco, TipoDisco } from '@vynlist/shared';

export const NOMBRE_TIPO: Record<TipoDisco, string> = {
  album: 'Álbum',
  ep: 'EP',
  single: 'Sencillo',
  other: 'Otro',
};

export const contar = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

export const nombres = (disco: Pick<ResumenDisco, 'artistas'>) =>
  disco.artistas.map((artista) => artista.nombre).join(', ');

/** Kind, year and songs. What is not known does not appear. */
export const ficha = (disco: ResumenDisco) =>
  [
    NOMBRE_TIPO[disco.tipo],
    disco.anio,
    disco.canciones && contar(disco.canciones, 'canción', 'canciones'),
  ]
    .filter(Boolean)
    .join(', ');

export function duracion(ms: number): string {
  const segundos = Math.round(ms / 1000);
  return `${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, '0')}`;
}
