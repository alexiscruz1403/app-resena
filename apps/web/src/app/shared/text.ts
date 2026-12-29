import type { ReleaseSummary, ReleaseKind } from '@vynlist/shared';

export const KIND_NAME: Record<ReleaseKind, string> = {
  album: 'Álbum',
  ep: 'EP',
  single: 'Sencillo',
  other: 'Otro',
};

const DATE = new Intl.DateTimeFormat('es-AR', { dateStyle: 'long' });
const DATE_TIME = new Intl.DateTimeFormat('es-AR', { dateStyle: 'long', timeStyle: 'short' });
export const formatDate = (date: string) => DATE.format(new Date(date));
export const formatDateTime = (date: string) => DATE_TIME.format(new Date(date));

const SHORT_DATE_TIME = new Intl.DateTimeFormat('es-AR', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
/** As in 29/12/2026 13:33. The browser would put a comma in the middle. */
export const formatShortDateTime = (date: string) =>
  SHORT_DATE_TIME.format(new Date(date)).replace(/,\s*/, ' ');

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
