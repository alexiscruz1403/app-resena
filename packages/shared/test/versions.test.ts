import { describe, expect, it } from 'vitest';
import { groupVersions, type ReleaseSummary, baseTitle } from '../src/index.js';

const release = (
  id: string,
  title: string,
  extra: Partial<ReleaseSummary> = {},
): ReleaseSummary => ({
  id,
  title,
  artists: [{ id: 'costa', name: 'Costa Fantasma' }],
  kind: 'album',
  year: 2020,
  trackCount: 10,
  cover: null,
  ...extra,
});

describe('baseTitle', () => {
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
  ])('%s → %s', (title, base) => {
    expect(baseTitle(title)).toBe(base);
  });
});

describe('groupVersions', () => {
  it('puts the editions under the first one, in the order of the search', () => {
    const groups = groupVersions([
      release('a', 'Marea Baja'),
      release('x', 'Otro'),
      release('b', 'Marea Baja (Deluxe)'),
    ]);
    expect(groups.map((g) => g.main.id)).toEqual(['a', 'x']);
    expect(groups[0]?.versions.map((v) => v.id)).toEqual(['a', 'b']);
    expect(groups[1]?.versions).toEqual([]);
  });

  it('keeps apart another artist, and a single with the name of the album', () => {
    const groups = groupVersions([
      release('a', 'Marea'),
      release('b', 'Marea', { kind: 'single' }),
      release('c', 'Marea', { artists: [{ id: 'vera', name: 'Vera' }] }),
    ]);
    expect(groups).toHaveLength(3);
  });

  it('ignores a record repeated between pages', () => {
    expect(groupVersions([release('a', 'Marea'), release('a', 'Marea')])[0]?.versions).toEqual([]);
  });
});
