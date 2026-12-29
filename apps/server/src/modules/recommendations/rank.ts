import { RECOMMENDATIONS_MIN } from '@vynlist/shared';
import type { StoredRecommendation } from '../../db/schema.js';

export const CANDIDATES = 40;
const PER_ARTIST = 2;
const MAX_SOURCES = 10;
/** Of another record by an artist the person likes: near the most similar artists. */
export const SAME_ARTIST = 0.7;

/** What each one loses for every better one with the same reason. */
const REPEATED = 0.03;

export interface Candidate extends StoredRecommendation {
  /** The one it is by. */
  artistKey: string;
  weight: number;
}

/** The artists at or above the average of the person. With equal scores, nobody is above it. */
export function chooseSources<T extends { score: number }>(artists: T[], average: number): T[] {
  return artists
    .filter(({ score }) => score >= average)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SOURCES);
}

/** How much the person likes each genre, from 0 to 1. The first genres of an artist weigh more. */
export function genreTaste(artists: { score: number; genres: string[] }[]): Map<string, number> {
  const taste = new Map<string, number>();
  for (const { score, genres } of artists) {
    for (const [position, genre] of genres.entries()) {
      taste.set(genre, (taste.get(genre) ?? 0) + score / (position + 1));
    }
  }
  const most = Math.max(...taste.values());
  return new Map(
    [...taste]
      .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
      .map(([genre, weight]) => [genre, weight / most]),
  );
}

/** By similarity, the score of the artist it comes from and the genres in common (SPEC 7). */
export function weigh(
  { similarity, score, genres }: { similarity: number; score: number; genres: string[] },
  taste: Map<string, number>,
): number {
  const match = Math.max(0, ...genres.map((genre) => taste.get(genre) ?? 0));
  return 0.5 * similarity + 0.3 * (score / 10) + 0.2 * match;
}

/**
 * The best first, taking turns between groups. A very popular artist has many similar ones near the
 * top, and would leave no place for the rest of what the person likes.
 */
export function takeTurns<T>(
  items: T[],
  weightOf: (item: T) => number,
  groupOf: (item: T) => string,
): T[] {
  const groups = new Map<string, number>();
  return [...items]
    .sort((a, b) => weightOf(b) - weightOf(a))
    .map((item) => {
      const group = groupOf(item);
      const before = groups.get(group) ?? 0;
      groups.set(group, before + 1);
      return { item, weight: weightOf(item) - before * REPEATED };
    })
    .sort((a, b) => b.weight - a.weight)
    .map(({ item }) => item);
}

/**
 * The best ones, at most two by each artist. That limit only gives way when there would be fewer
 * than ten.
 */
export function choose(candidates: Candidate[]): Candidate[] {
  const chosen: Candidate[] = [];
  const spare: Candidate[] = [];
  const seen = new Set<string>();
  const byArtist = new Map<string, number>();
  const sorted = takeTurns(
    candidates,
    ({ weight }) => weight,
    ({ reason }) => JSON.stringify(reason),
  );
  for (const candidate of sorted) {
    const keys = [candidate.id, candidate.mbid].flatMap((id) =>
      id ? `${candidate.kind}:${id}` : [],
    );
    if (keys.some((key) => seen.has(key))) continue;
    for (const key of keys) seen.add(key);
    const count = byArtist.get(candidate.artistKey) ?? 0;
    byArtist.set(candidate.artistKey, count + 1);
    (count < PER_ARTIST ? chosen : spare).push(candidate);
  }
  const missing = Math.max(0, RECOMMENDATIONS_MIN - chosen.length);
  return [...chosen, ...spare.slice(0, missing)].slice(0, CANDIDATES);
}
