import { describe, expect, it } from 'vitest';
import { corregir, paginar } from '../src/modules/catalog/discografia.js';
import type { DiscoDeArtista } from '../src/modules/catalog/providers/provider.js';

const disco = (id: string, extra: Partial<DiscoDeArtista> = {}): DiscoDeArtista => ({
  id,
  title: id,
  artists: [],
  kind: 'album',
  year: 2020,
  trackCount: 1,
  cover: null,
  fecha: '2020-01-01',
  ...extra,
});

describe('corregir', () => {
  it('takes the kind and the original year from MusicBrainz', () => {
    const [ep, reedicion, otro] = corregir(
      [
        disco('Arena Fina', { kind: 'single' }),
        disco('Marea Baja (Remastered)', { year: 2021 }),
        disco('Otro'),
      ],
      [
        { titulo: 'Arena fina', tipo: 'ep', anio: 2019 },
        { titulo: 'Marea Baja', tipo: 'album', anio: 2001 },
      ],
    );
    expect(ep).toMatchObject({ kind: 'ep', year: 2019 });
    expect(reedicion).toMatchObject({ kind: 'album', year: 2001 });
    expect(otro).toEqual(disco('Otro'));
  });

  it('does not turn a single into the album with the same name', () => {
    const conocidos = [
      { titulo: 'Marea', tipo: 'album', anio: 2001 },
      { titulo: 'Marea', tipo: 'single', anio: 2002 },
    ] as const;
    const [single, album] = corregir(
      [disco('Marea', { kind: 'single' }), disco('Marea')],
      conocidos,
    );
    expect(single).toMatchObject({ kind: 'single', year: 2002 });
    expect(album).toMatchObject({ kind: 'album', year: 2001 });
  });

  it('chooses the closest year between two with the same name', () => {
    const [elegido] = corregir(
      [disco('Costa', { year: 2019 })],
      [
        { titulo: 'Costa', tipo: 'album', anio: 1994 },
        { titulo: 'Costa', tipo: 'album', anio: 2018 },
      ],
    );
    expect(elegido?.year).toBe(2018);
  });
});

describe('paginar', () => {
  const lista = [
    ...Array.from({ length: 12 }, (_, i) => disco(`a${i}`, { year: 2000 + i })),
    disco('ep', { kind: 'ep', year: 2030 }),
    disco('sin fecha', { kind: 'single', year: null, fecha: '' }),
  ];

  it('goes from the newest to the oldest, ten at a time', () => {
    const primera = paginar(lista, undefined, 1);
    expect(primera.releases).toHaveLength(10);
    expect(primera.releases[0]?.id).toBe('ep');
    expect(primera).toMatchObject({ page: 1, pages: 2, total: 14 });
    expect(paginar(lista, undefined, 2).releases.at(-1)?.id).toBe('sin fecha');
  });

  it('counts the whole list even with a filter', () => {
    const { counts, total } = paginar(lista, 'ep', 1);
    expect(counts).toEqual({ all: 14, album: 12, ep: 1, single: 1, other: 0 });
    expect(total).toBe(1);
  });

  it('gives the last page when asked for one that does not exist', () => {
    expect(paginar(lista, 'album', 99)).toMatchObject({ page: 2, pages: 2 });
    expect(paginar([], undefined, 3)).toMatchObject({ page: 1, pages: 1, releases: [] });
  });
});
