import type { ReleaseSummary } from './catalog.js';

const EDITION =
  /\b(deluxe|expanded|extended|remaster(ed)?|remasterizad[oa]|anniversary|aniversario|edition|edici[oó]n|versi[oó]n|bonus|special|live|en vivo|ao vivo|unplugged|ac[uú]stico|acoustic|demos?|remix(es|ed)?|mono|stereo|explicit|clean|reissue|super)\b/i;

/** The title without what tells one edition from another, to compare records. */
export function baseTitle(title: string): string {
  const withoutEdition = title
    .replace(/\s*[([]([^)\]]*)[)\]]/g, (todo, dentro: string) => (EDITION.test(dentro) ? '' : todo))
    .replace(/\s+[-–—]\s+([^-–—]*)$/, (todo, final: string) => (EDITION.test(final) ? '' : todo));
  return normalize(withoutEdition) || normalize(title) || title.trim().toLowerCase();
}

/** Ignores case, accents and punctuation. Keeps the letters of every alphabet. */
export function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export interface VersionGroup {
  main: ReleaseSummary;
  /** Every version, the main one included. Empty when there is only one. */
  versions: ReleaseSummary[];
}

/**
 * Puts the editions of a record together and keeps the order of the search. A single and an album
 * with the same name are different records, so the kind counts too.
 */
export function groupVersions(releases: readonly ReleaseSummary[]): VersionGroup[] {
  const groups = new Map<string, Map<string, ReleaseSummary>>();
  for (const release of releases) {
    const artist = release.artists[0];
    const key = [
      artist?.id ?? normalize(artist?.name ?? ''),
      release.kind === 'album' ? 'album' : 'short',
      baseTitle(release.title),
    ].join('|');
    const group = groups.get(key) ?? new Map<string, ReleaseSummary>();
    // Two pages of results can repeat a record.
    if (!group.has(release.id)) group.set(release.id, release);
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const versions = [...group.values()];
    return { main: versions[0]!, versions: versions.length > 1 ? versions : [] };
  });
}
