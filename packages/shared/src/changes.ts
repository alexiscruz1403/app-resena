/* Apart from the schemas, so the web can use it without downloading Zod. */
import type { OwnRelease, OwnSong, ReviewKind } from './reviews.js';
import { average } from './scores.js';

/** What a change that was not sent yet leaves. */
export interface LocalChange {
  kind: ReviewKind;
  id: string;
  score: number | null;
  body: string | null;
  /** Removes a record with the scores of its songs. */
  scores?: boolean;
}

/** A record as it is after some changes, before the server knows them. `ids`: all of its ids. */
export function applyChanges(
  own: OwnRelease,
  ids: readonly string[],
  changes: readonly LocalChange[],
): OwnRelease {
  let { body, songs } = own;
  for (const change of changes) {
    if (change.kind === 'recording') {
      songs = songs.map((song) =>
        song.trackId === change.id
          ? withContent(song, { score: change.score, body: change.body })
          : song,
      );
    } else if (change.kind === 'release' && ids.includes(change.id)) {
      body = change.body;
      if (change.scores) songs = songs.map((song) => withContent(song, { ...song, score: null }));
    }
  }
  // The same song can be twice in a record, and it counts once.
  const scores = [...new Map(songs.map((song) => [song.trackId, song.score])).values()].filter(
    (score) => score !== null,
  );
  const empty = scores.length === 0 && body === null;
  return {
    ...own,
    id: empty ? null : own.id,
    body,
    songs,
    score: average(scores),
    rated: scores.length,
  };
}

const withContent = (
  song: OwnSong,
  { score, body }: { score: number | null; body: string | null },
) =>
  ({
    ...song,
    score,
    body,
    id: score === null && body === null ? null : song.id,
  }) satisfies OwnSong;
