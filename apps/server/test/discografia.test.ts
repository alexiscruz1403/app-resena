import { describe, expect, it } from 'vitest';
import { corregir, paginar } from '../src/modules/catalog/discografia.js';
import type { DiscoDeArtista } from '../src/modules/catalog/providers/provider.js';

const disco = (id: string, extra: Partial<DiscoDeArtista> = {}): DiscoDeArtista => ({
  id,
  titulo: id,
  artistas: [],
  tipo: 'album',
  anio: 2020,
  canciones: 1,
  portada: null,
  fecha: '2020-01-01',
  ...extra,
});

describe('corregir', () => {
  it('takes the kind and the original year from MusicBrainz', () => {
    const [ep, reedicion, otro] = corregir(
      [
        disco('Arena Fina', { tipo: 'single' }),
        disco('Marea Baja (Remastered)', { anio: 2021 }),
        disco('Otro'),
      ],
      [
        { titulo: 'Arena fina', tipo: 'ep', anio: 2019 },
        { titulo: 'Marea Baja', tipo: 'album', anio: 2001 },
      ],
    );
    expect(ep).toMatchObject({ tipo: 'ep', anio: 2019 });
    expect(reedicion).toMatchObject({ tipo: 'album', anio: 2001 });
    expect(otro).toEqual(disco('Otro'));
  });

  it('does not turn a single into the album with the same name', () => {
    const conocidos = [
      { titulo: 'Marea', tipo: 'album', anio: 2001 },
      { titulo: 'Marea', tipo: 'single', anio: 2002 },
    ] as const;
    const [single, album] = corregir(
      [disco('Marea', { tipo: 'single' }), disco('Marea')],
      conocidos,
    );
    expect(single).toMatchObject({ tipo: 'single', anio: 2002 });
    expect(album).toMatchObject({ tipo: 'album', anio: 2001 });
  });

  it('chooses the closest year between two with the same name', () => {
    const [elegido] = corregir(
      [disco('Costa', { anio: 2019 })],
      [
        { titulo: 'Costa', tipo: 'album', anio: 1994 },
        { titulo: 'Costa', tipo: 'album', anio: 2018 },
      ],
    );
    expect(elegido?.anio).toBe(2018);
  });
});

describe('paginar', () => {
  const lista = [
    ...Array.from({ length: 12 }, (_, i) => disco(`a${i}`, { anio: 2000 + i })),
    disco('ep', { tipo: 'ep', anio: 2030 }),
    disco('sin fecha', { tipo: 'single', anio: null, fecha: '' }),
  ];

  it('goes from the newest to the oldest, ten at a time', () => {
    const primera = paginar(lista, undefined, 1);
    expect(primera.discos).toHaveLength(10);
    expect(primera.discos[0]?.id).toBe('ep');
    expect(primera).toMatchObject({ pagina: 1, paginas: 2, total: 14 });
    expect(paginar(lista, undefined, 2).discos.at(-1)?.id).toBe('sin fecha');
  });

  it('counts the whole list even with a filter', () => {
    const { cantidades, total } = paginar(lista, 'ep', 1);
    expect(cantidades).toEqual({ todos: 14, album: 12, ep: 1, single: 1, other: 0 });
    expect(total).toBe(1);
  });

  it('gives the last page when asked for one that does not exist', () => {
    expect(paginar(lista, 'album', 99)).toMatchObject({ pagina: 2, paginas: 2 });
    expect(paginar([], undefined, 3)).toMatchObject({ pagina: 1, paginas: 1, discos: [] });
  });
});
