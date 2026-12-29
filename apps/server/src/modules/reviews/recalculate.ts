import { type SQL, sql } from 'drizzle-orm';
import type { Tx } from '../catalog/recordings.js';

/** For `= ANY(...)`: Drizzle would send an array as a list of parameters. */
export const uuids = (ids: readonly string[]): SQL =>
  sql`ARRAY[${sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `,
  )}]::uuid[]`;

/**
 * The score of a record is the average of its songs (SPEC 10.1). Runs in the transaction that
 * changed them. It only touches the reviews that exist and that change.
 */
export async function recalculate(tx: Tx, releases: string[], userId?: string): Promise<void> {
  if (releases.length === 0) return;
  await tx.execute(sql`
    UPDATE review r
    SET score = s.score,
        tracks_rated = s.rated,
        published_at = CASE WHEN s.rated = s.total THEN coalesce(r.published_at, now()) END,
        deleted_at = CASE WHEN s.rated = 0 AND r.body IS NULL THEN now() END,
        version = r.version + 1,
        updated_at = now()
    FROM (
      SELECT o.id, round(avg(x.score), 2) AS score, count(x.score) AS rated, count(*) AS total
      FROM review o
      JOIN (SELECT DISTINCT release_group_id, recording_id FROM track) t
        ON t.release_group_id = o.release_group_id
      LEFT JOIN review x
        ON x.recording_id = t.recording_id AND x.user_id = o.user_id AND x.deleted_at IS NULL
      WHERE o.release_group_id = ANY(${uuids(releases)})
        AND o.deleted_at IS NULL
        ${userId ? sql`AND o.user_id = ${userId}` : sql``}
      GROUP BY o.id
    ) s
    WHERE r.id = s.id AND (
      r.score IS DISTINCT FROM s.score
      OR r.tracks_rated IS DISTINCT FROM s.rated
      OR (r.published_at IS NOT NULL) <> (s.rated = s.total)
      OR (s.rated = 0 AND r.body IS NULL)
    )`);
}
