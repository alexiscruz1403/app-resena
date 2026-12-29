import { describe, expect, it } from 'vitest';
import {
  type Candidate,
  CANDIDATES,
  choose,
  chooseSources,
  genreTaste,
  weigh,
} from '../src/modules/recommendations/rank.js';

const candidate = (n: number, extra: Partial<Candidate> = {}): Candidate => ({
  kind: 'release',
  id: `r${n}`,
  mbid: `m${n}`,
  title: `Disco ${n}`,
  artists: [],
  year: null,
  reason: { type: 'genre', genre: 'rock' },
  artistKey: `a${n}`,
  weight: -n,
  ...extra,
});
const list = (length: number, extra: Partial<Candidate> = {}) =>
  Array.from({ length }, (_, n) => candidate(n, extra));

describe('artists it starts from', () => {
  it('takes the ones at the average or over it, best first', () => {
    const artists = [{ score: 5 }, { score: 7 }, { score: 9 }];
    expect(chooseSources(artists, 7)).toEqual([{ score: 9 }, { score: 7 }]);
  });
  it('still has some when every score is the same', () => {
    expect(chooseSources([{ score: 8 }, { score: 8 }], 8)).toHaveLength(2);
  });
  it('uses ten at most', () => {
    expect(chooseSources(Array(30).fill({ score: 8 }), 8)).toHaveLength(10);
  });
});

describe('weight', () => {
  const taste = genreTaste([
    { score: 9, genres: ['rock', 'folk'] },
    { score: 8, genres: ['rock'] },
  ]);
  it('knows the genres, from the favorite one', () => {
    expect([...taste.keys()]).toEqual(['rock', 'folk']);
    expect(taste.get('rock')).toBe(1);
    expect(genreTaste([]).size).toBe(0);
  });
  it('goes up with each of the three', () => {
    const base = { similarity: 0.5, score: 5, genres: [] };
    const plain = weigh(base, taste);
    expect(weigh({ ...base, similarity: 1 }, taste)).toBeGreaterThan(plain);
    expect(weigh({ ...base, score: 9 }, taste)).toBeGreaterThan(plain);
    expect(weigh({ ...base, genres: ['folk'] }, taste)).toBeGreaterThan(plain);
    expect(weigh({ ...base, genres: ['cumbia'] }, taste)).toBe(plain);
  });
});

describe('choice', () => {
  it('sorts them and leaves two by each artist', () => {
    const some = [
      ...list(12),
      ...[20, 21, 22].map((n) => candidate(n, { artistKey: 'same', weight: n })),
    ];
    const chosen = choose(some);
    expect(chosen.slice(0, 3).map(({ id }) => id)).toEqual(['r22', 'r21', 'r0']);
    expect(chosen).toHaveLength(14);
  });
  it('lets an artist have more only to reach ten', () => {
    expect(choose(list(15, { artistKey: 'same' }))).toHaveLength(10);
    expect(choose([...list(9), candidate(9, { artistKey: 'a0' })])).toHaveLength(10);
  });
  it('has nothing twice, by either id', () => {
    const twice = [candidate(1), candidate(2, { id: 'r1' }), candidate(3, { mbid: 'm1' })];
    expect(choose(twice)).toHaveLength(1);
    // The id of an artist can not hide a record.
    expect(choose([candidate(1), candidate(1, { kind: 'artist' })])).toHaveLength(2);
  });
  it('takes turns between the reasons', () => {
    const similar = (artist: string, from: number, weight: number) =>
      Array.from({ length: 12 }, (_, n) =>
        candidate(from + n, { reason: { type: 'similar', artist }, weight: weight - n / 1000 }),
      );
    const record = candidate(50, { reason: { type: 'more_from', artist: 'Popular' }, weight: 0.8 });
    const first = choose([...similar('Popular', 0, 0.95), ...similar('Otra', 20, 0.85), record]);
    const reasons = first.slice(0, 12).map(({ reason }) => JSON.stringify(reason));
    expect(first[0]!.id).toBe('r0');
    expect(reasons.filter((reason) => reason.includes('Otra')).length).toBeGreaterThanOrEqual(3);
    expect(first.slice(0, 12)).toContainEqual(record);
  });
  it('keeps forty', () => {
    expect(choose(list(60))).toHaveLength(CANDIDATES);
  });
});
