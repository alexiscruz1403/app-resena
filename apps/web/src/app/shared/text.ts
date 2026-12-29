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

const TIME = new Intl.DateTimeFormat('es-AR', {
  hour: 'numeric',
  minute: '2-digit',
  hourCycle: 'h23',
});
/** Of the last days, as in "hoy, 9:40". */
export function formatRecent(date: string, now = new Date()): string {
  const when = new Date(date);
  const midnight = (day: Date) => new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const days = Math.round((midnight(now).getTime() - midnight(when).getTime()) / 86_400_000);
  if (days === 0) return `hoy, ${TIME.format(when)}`;
  if (days === 1) return `ayer, ${TIME.format(when)}`;
  return formatShortDateTime(date);
}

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
