import { describe, expect, it } from 'vitest';
import { applyChanges, type LocalChange, type OwnRelease } from '../src/index.js';

const song = (
  position: number,
  trackId: string,
  score: number | null,
  body: string | null = null,
) => ({
  disc: 1,
  position,
  trackId,
  id: score === null && body === null ? null : `id-${trackId}`,
  version: 1,
  score,
  body,
  alsoIn: [],
});
const own: OwnRelease = {
  id: 'release',
  version: 3,
  score: 8,
  body: 'Bueno',
  rated: 1,
  total: 3,
  songs: [song(1, 'a', 8), song(2, 'b', null), song(3, 'c', null), song(4, 'a', 8)],
};
const change = (id: string, score: number | null, extra: Partial<LocalChange> = {}) =>
  ({ kind: 'recording', id, score, body: null, ...extra }) satisfies LocalChange;

describe('changes that were not sent', () => {
  it('counts once a song that is twice', () => {
    const result = applyChanges(own, ['r'], [change('a', 10), change('b', 5)]);
    expect(result).toMatchObject({ score: 7.5, rated: 2, total: 3, body: 'Bueno' });
    expect(result.songs.map((one) => one.score)).toEqual([10, 5, null, 10]);
  });

  it('the last one of a song stays', () => {
    expect(applyChanges(own, ['r'], [change('b', 5), change('b', 2)]).songs[1]!.score).toBe(2);
  });

  it('deletes a record, alone or with its scores', () => {
    const remove = change('r', null, { kind: 'release' });
    expect(applyChanges(own, ['r'], [remove])).toMatchObject({
      id: 'release',
      body: null,
      score: 8,
    });
    const all = applyChanges(own, ['x', 'r'], [{ ...remove, scores: true }]);
    expect(all).toMatchObject({ id: null, body: null, score: null, rated: 0 });
    expect(all.songs.every((one) => one.id === null)).toBe(true);
  });

  it('ignores the ones of other resources', () => {
    const other = [change('z', 1), change('other', null, { kind: 'release', body: 'x' })];
    expect(applyChanges(own, ['r'], other)).toEqual(own);
  });
});
