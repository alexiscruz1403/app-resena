import { describe, expect, it } from 'vitest';
import { correct, paginate } from '../src/modules/catalog/discography.js';
import type { ArtistRelease } from '../src/modules/catalog/providers/provider.js';

const release = (id: string, extra: Partial<ArtistRelease> = {}): ArtistRelease => ({
  id,
  title: id,
  artists: [],
  kind: 'album',
  year: 2020,
  trackCount: 1,
  cover: null,
  date: '2020-01-01',
  ...extra,
});

describe('correct', () => {
  it('takes the kind and the original year from MusicBrainz', () => {
    const [ep, reissue, other] = correct(
      [
        release('Arena Fina', { kind: 'single' }),
        release('Marea Baja (Remastered)', { year: 2021 }),
        release('Otro'),
      ],
      [
        { title: 'Arena fina', kind: 'ep', year: 2019 },
        { title: 'Marea Baja', kind: 'album', year: 2001 },
      ],
    );
    expect(ep).toMatchObject({ kind: 'ep', year: 2019 });
    expect(reissue).toMatchObject({ kind: 'album', year: 2001 });
    expect(other).toEqual(release('Otro'));
  });

  it('does not turn a single into the album with the same name', () => {
    const knownReleases = [
      { title: 'Marea', kind: 'album', year: 2001 },
      { title: 'Marea', kind: 'single', year: 2002 },
    ] as const;
    const [single, album] = correct(
      [release('Marea', { kind: 'single' }), release('Marea')],
      knownReleases,
    );
    expect(single).toMatchObject({ kind: 'single', year: 2002 });
    expect(album).toMatchObject({ kind: 'album', year: 2001 });
  });

  it('chooses the closest year between two with the same name', () => {
    const [chosen] = correct(
      [release('Costa', { year: 2019 })],
      [
        { title: 'Costa', kind: 'album', year: 1994 },
        { title: 'Costa', kind: 'album', year: 2018 },
      ],
    );
    expect(chosen?.year).toBe(2018);
  });
});

describe('paginate', () => {
  const list = [
    ...Array.from({ length: 12 }, (_, i) => release(`a${i}`, { year: 2000 + i })),
    release('ep', { kind: 'ep', year: 2030 }),
    release('sin fecha', { kind: 'single', year: null, date: '' }),
  ];

  it('goes from the newest to the oldest, ten at a time', () => {
    const first = paginate(list, undefined, 1);
    expect(first.releases).toHaveLength(10);
    expect(first.releases[0]?.id).toBe('ep');
    expect(first).toMatchObject({ page: 1, pages: 2, total: 14 });
    expect(paginate(list, undefined, 2).releases.at(-1)?.id).toBe('sin fecha');
  });

  it('counts the whole list even with a filter', () => {
    const { counts, total } = paginate(list, 'ep', 1);
    expect(counts).toEqual({ all: 14, album: 12, ep: 1, single: 1, other: 0 });
    expect(total).toBe(1);
  });

  it('gives the last page when asked for one that does not exist', () => {
    expect(paginate(list, 'album', 99)).toMatchObject({ page: 2, pages: 2 });
    expect(paginate([], undefined, 3)).toMatchObject({ page: 1, pages: 1, releases: [] });
  });
});
