import { describe, expect, it } from 'vitest';
import { agruparVersiones, type ResumenDisco, tituloBase } from '../src/index.js';

const disco = (id: string, titulo: string, extra: Partial<ResumenDisco> = {}): ResumenDisco => ({
  id,
  titulo,
  artistas: [{ id: 'costa', nombre: 'Costa Fantasma' }],
  tipo: 'album',
  anio: 2020,
  canciones: 10,
  portada: null,
  ...extra,
});

describe('tituloBase', () => {
  it.each([
    ['Marea Baja (Deluxe Edition)', 'marea baja'],
    ['Marea Baja [2021 Remastered]', 'marea baja'],
    ['Marea Baja - Live', 'marea baja'],
    ['Canción (Edición Aniversario)', 'cancion'],
    // Not an edition: it is part of the name.
    ['Marea (Parte 2)', 'marea parte 2'],
    ['Live at the Pier', 'live at the pier'],
    ['Alive', 'alive'],
    ['夜の海', '夜の海'],
    ['(Deluxe)', 'deluxe'],
    ['???', '???'],
  ])('%s → %s', (titulo, base) => {
    expect(tituloBase(titulo)).toBe(base);
  });
});

describe('agruparVersiones', () => {
  it('puts the editions under the first one, in the order of the search', () => {
    const grupos = agruparVersiones([
      disco('a', 'Marea Baja'),
      disco('x', 'Otro'),
      disco('b', 'Marea Baja (Deluxe)'),
    ]);
    expect(grupos.map((g) => g.principal.id)).toEqual(['a', 'x']);
    expect(grupos[0]?.versiones.map((v) => v.id)).toEqual(['a', 'b']);
    expect(grupos[1]?.versiones).toEqual([]);
  });

  it('keeps apart another artist, and a single with the name of the album', () => {
    const grupos = agruparVersiones([
      disco('a', 'Marea'),
      disco('b', 'Marea', { tipo: 'single' }),
      disco('c', 'Marea', { artistas: [{ id: 'vera', nombre: 'Vera' }] }),
    ]);
    expect(grupos).toHaveLength(3);
  });

  it('ignores a record repeated between pages', () => {
    expect(agruparVersiones([disco('a', 'Marea'), disco('a', 'Marea')])[0]?.versiones).toEqual([]);
  });
});
