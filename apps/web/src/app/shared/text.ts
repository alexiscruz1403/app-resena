import type { ReleaseSummary, ReleaseKind } from '@vynlist/shared';

export const KIND_NAME: Record<ReleaseKind, string> = {
  album: 'Álbum',
  ep: 'EP',
  single: 'Sencillo',
  other: 'Otro',
};

export const pluralize = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const artistNames = (release: Pick<ReleaseSummary, 'artists'>) =>
  release.artists.map((artist) => artist.name).join(', ');

/** Kind, year and songs. What is not known does not appear. */
export const facts = (release: ReleaseSummary) =>
  [
    KIND_NAME[release.kind],
    release.year,
    release.trackCount && pluralize(release.trackCount, 'canción', 'canciones'),
  ]
    .filter(Boolean)
    .join(', ');

export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
