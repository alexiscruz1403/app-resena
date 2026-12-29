import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { numberOrNull, publicId } from '../reviews/service.js';

/** What a person already scored. A record counts from its first song. */
export interface Rated {
  /** Songs and artists (REC-1). */
  count: number;
  /** Their average. Null without scores. */
  average: number | null;
  /** Public ids and MBIDs of the records and the artists, as `release:…` and `artist:…`. */
  keys: Set<string>;
}

export async function ratedBy(db: Db, userId: string): Promise<Rated> {
  const scored = sql`
    SELECT recording_id, artist_id, score FROM review
    WHERE user_id = ${userId} AND score IS NOT NULL AND deleted_at IS NULL
      AND release_group_id IS NULL`;
  const { rows: totals } = await db.execute<{ count: number; average: string | null }>(
    sql`SELECT count(*)::int AS count, avg(score) AS average FROM (${scored}) s`,
  );
  const { rows } = await db.execute<{ key: string }>(sql`
    WITH scored AS (${scored}),
    releases AS (
      SELECT DISTINCT t.release_group_id AS id
      FROM scored s JOIN track t ON t.recording_id = s.recording_id
    )
    SELECT 'release:' || id AS key FROM releases
    UNION SELECT 'release:' || g.mbid FROM releases r JOIN release_group g ON g.id = r.id
      WHERE g.mbid IS NOT NULL
    UNION SELECT 'release:' || e.external_id FROM releases r
      JOIN external_ref e ON e.release_group_id = r.id
    UNION SELECT 'artist:' || artist_id FROM scored WHERE artist_id IS NOT NULL
    UNION SELECT 'artist:' || a.mbid FROM scored s JOIN artist a ON a.id = s.artist_id
      WHERE a.mbid IS NOT NULL
    UNION SELECT 'artist:' || e.external_id FROM scored s
      JOIN external_ref e ON e.artist_id = s.artist_id`);
  return {
    count: totals[0]!.count,
    average: numberOrNull(totals[0]!.average),
    keys: new Set(rows.map((row) => row.key)),
  };
}

export interface KnownArtist extends Record<string, unknown> {
  mbid: string | null;
  name: string | null;
  /** The one of the artist or, without it, the average of their songs. */
  score: number;
  /** Ids of Spotify. */
  ids: string[];
  genres: string[];
}

/** The artists of what a person scored, best first. */
export async function artistsOf(db: Db, userId: string): Promise<KnownArtist[]> {
  const { rows } = await db.execute<KnownArtist>(sql`
    WITH scored AS (
      SELECT recording_id, artist_id, score FROM review
      WHERE user_id = ${userId} AND score IS NOT NULL AND deleted_at IS NULL
        AND release_group_id IS NULL
    ),
    -- Without its own credits, a song is by whoever the record is by.
    songs AS (
      SELECT s.recording_id, s.score, c.artist_id
      FROM scored s JOIN artist_credit c ON c.recording_id = s.recording_id
      UNION
      SELECT s.recording_id, s.score, c.artist_id
      FROM scored s
      JOIN track t ON t.recording_id = s.recording_id
      JOIN artist_credit c ON c.release_group_id = t.release_group_id
      WHERE NOT EXISTS (SELECT 1 FROM artist_credit k WHERE k.recording_id = s.recording_id)
    ),
    averages AS (SELECT artist_id, avg(score) AS score FROM songs GROUP BY artist_id),
    own AS (SELECT artist_id, score FROM scored WHERE artist_id IS NOT NULL)
    SELECT a.mbid, a.name, coalesce(o.score, v.score)::float8 AS score,
      ARRAY(
        SELECT e.external_id FROM external_ref e
        WHERE e.artist_id = a.id AND e.provider = 'spotify' ORDER BY e.external_id
      ) AS ids,
      ARRAY(
        SELECT g.name FROM resource_genre r JOIN genre g ON g.id = r.genre_id
        WHERE r.artist_id = a.id ORDER BY r.position
      ) AS genres
    FROM averages v FULL JOIN own o ON o.artist_id = v.artist_id
    JOIN artist a ON a.id = coalesce(o.artist_id, v.artist_id)
    ORDER BY score DESC, a.id`);
  return rows;
}

export interface GroupRecord extends Record<string, unknown> {
  id: string;
  mbid: string | null;
  title: string | null;
  artists: string[];
  artistKey: string | null;
  year: number | null;
  genres: string[];
  score: number;
  count: number;
}

/**
 * The records with the best average that a person did not rate yet. As on the page of each record,
 * it is the one of who rated all of its songs, and it does not say who they are.
 */
export async function bestOfGroup(
  db: Db,
  userId: string,
  limit: number,
  genres?: string[],
): Promise<GroupRecord[]> {
  const inGenres = genres
    ? sql`AND g.title IS NOT NULL AND EXISTS (
        SELECT 1 FROM resource_genre r JOIN genre n ON n.id = r.genre_id
        WHERE r.release_group_id = g.id
          AND n.name IN (SELECT jsonb_array_elements_text(${JSON.stringify(genres)}::jsonb)))`
    : sql``;
  const { rows } = await db.execute<GroupRecord>(sql`
    WITH songs AS (SELECT DISTINCT release_group_id, recording_id FROM track),
    totals AS (SELECT release_group_id, count(*) AS songs FROM songs GROUP BY release_group_id),
    complete AS (
      SELECT s.release_group_id, round(avg(r.score), 2) AS score
      FROM songs s
      JOIN totals t ON t.release_group_id = s.release_group_id
      JOIN review r ON r.recording_id = s.recording_id
        AND r.score IS NOT NULL AND r.deleted_at IS NULL
      GROUP BY s.release_group_id, r.user_id, t.songs
      HAVING count(*) = t.songs
    ),
    best AS (
      SELECT release_group_id AS id, round(avg(score), 2) AS score, count(*)::int AS count
      FROM complete GROUP BY release_group_id
    ),
    -- Two editions of the same record are one.
    records AS (
      SELECT DISTINCT ON (coalesce(g.mbid, g.id)) g.*, b.score, b.count
      FROM best b JOIN release_group g ON g.id = b.id
      WHERE g.track_count > 1 ${inGenres} AND NOT EXISTS (
        SELECT 1 FROM release_group o
        JOIN track t ON t.release_group_id = o.id
        JOIN review r ON r.recording_id = t.recording_id
        WHERE (o.id = g.id OR o.mbid = g.mbid)
          AND r.user_id = ${userId} AND r.score IS NOT NULL AND r.deleted_at IS NULL)
      ORDER BY coalesce(g.mbid, g.id), b.count DESC, g.id
    )
    SELECT ${publicId('release', sql`g.id`)} AS id, g.mbid, g.title, g.year,
      g.score::float8 AS score, g.count,
      ARRAY(
        SELECT a.name FROM artist_credit c JOIN artist a ON a.id = c.artist_id
        WHERE c.release_group_id = g.id AND a.name IS NOT NULL ORDER BY c.position
      ) AS artists,
      (
        SELECT coalesce(a.mbid, a.id)::text FROM artist_credit c JOIN artist a ON a.id = c.artist_id
        WHERE c.release_group_id = g.id ORDER BY c.position LIMIT 1
      ) AS "artistKey",
      ARRAY(
        SELECT n.name FROM resource_genre r JOIN genre n ON n.id = r.genre_id
        WHERE r.release_group_id = g.id ORDER BY r.position
      ) AS genres
    FROM records g
    ORDER BY g.score DESC, g.count DESC, g.id
    LIMIT ${limit}`);
  return rows;
}
