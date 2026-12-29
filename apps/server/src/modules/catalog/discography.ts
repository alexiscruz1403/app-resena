import {
  type Discography,
  RELEASES_PER_PAGE,
  normalize,
  type ReleaseKind,
  baseTitle,
} from '@vynlist/shared';
import type { ArtistRelease } from './providers/provider.js';

/** A record of the artist according to MusicBrainz. */
export interface KnownRelease {
  title: string;
  kind: ReleaseKind;
  year: number | null;
}

/** Spotify says "single" for some EPs, but it does not mix up an album with a single. */
const compatible = (spotify: ReleaseKind, known: ReleaseKind) =>
  spotify === 'single' ? known === 'single' || known === 'ep' : known !== 'single';

/** Kind and original year from MusicBrainz, when it has a record with the same title. */
export function correct(
  releases: readonly ArtistRelease[],
  knownReleases: readonly KnownRelease[],
): ArtistRelease[] {
  const byTitle = new Map<string, KnownRelease[]>();
  for (const known of knownReleases) {
    const key = normalize(known.title);
    byTitle.set(key, [...(byTitle.get(key) ?? []), known]);
  }
  return releases.map((release) => {
    const candidates = (
      byTitle.get(normalize(release.title)) ??
      byTitle.get(baseTitle(release.title)) ??
      []
    ).filter((known) => compatible(release.kind, known.kind));
    // Two records with the same name: the closest in time.
    const [chosen] = candidates.sort((a, b) => distance(a, release) - distance(b, release));
    return chosen ? { ...release, kind: chosen.kind, year: chosen.year ?? release.year } : release;
  });
}

const distance = (known: KnownRelease, release: ArtistRelease) =>
  known.year === null || release.year === null
    ? Number.MAX_SAFE_INTEGER
    : Math.abs(known.year - release.year);

/** Filters and pages over the whole list, so the counts are right from the first page. */
export function paginate(
  releases: readonly ArtistRelease[],
  kind: ReleaseKind | undefined,
  page: number,
): Pick<Discography, 'counts' | 'page' | 'pages' | 'total' | 'releases'> {
  const counts = { all: releases.length, album: 0, ep: 0, single: 0, other: 0 };
  for (const release of releases) counts[release.kind]++;

  const filtered = releases
    .filter((release) => !kind || release.kind === kind)
    .sort(
      (a, b) =>
        (b.year ?? 0) - (a.year ?? 0) ||
        b.date.localeCompare(a.date) ||
        a.title.localeCompare(b.title, 'es') ||
        a.id.localeCompare(b.id),
    );
  const pages = Math.max(1, Math.ceil(filtered.length / RELEASES_PER_PAGE));
  const current = Math.min(page, pages);
  const start = (current - 1) * RELEASES_PER_PAGE;
  return {
    counts,
    page: current,
    pages,
    total: filtered.length,
    releases: filtered
      .slice(start, start + RELEASES_PER_PAGE)
      .map(({ date: _date, ...release }) => release),
  };
}
