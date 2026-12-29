import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { artist, artistCredit, externalRef, recording, track } from '../../db/schema.js';
import { recalculate } from '../reviews/recalculate.js';

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const CATALOG_LOCK = 7_301;

/**
 * Before registering or merging resources, as the first thing of the transaction. The API and the
 * worker often do it at once, because opening a record starts the search in MusicBrainz.
 */
export async function lockCatalog(tx: Tx): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${CATALOG_LOCK})`);
}
/** Before saving a review: several can go at once, but nothing is merged meanwhile. */
export async function holdCatalog(tx: Tx): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock_shared(${CATALOG_LOCK})`);
}

/** Who reviewed both keeps the most recent one. */
async function mergeReviews(
  tx: Tx,
  column: 'recording_id' | 'artist_id',
  from: string,
  to: string,
): Promise<void> {
  const target = sql.identifier(column);
  const both = sql`r.user_id = o.user_id AND (
    (r.${target} = ${from} AND o.${target} = ${to}) OR
    (r.${target} = ${to} AND o.${target} = ${from})
  )`;
  await tx.execute(sql`
    UPDATE review r SET version = greatest(r.version, o.version) + 1
    FROM review o WHERE ${both}`);
  await tx.execute(sql`
    DELETE FROM review r USING review o
    WHERE ${both}
      AND (o.deleted_at IS NULL, o.updated_at, o.id) > (r.deleted_at IS NULL, r.updated_at, r.id)`);
  await tx.execute(sql`UPDATE review SET ${target} = ${to} WHERE ${target} = ${from}`);
}

/**
 * Two rows were the same song. `to` keeps what it knows and takes what only `from` had. Needs
 * `lockCatalog`.
 */
export async function mergeRecordings(tx: Tx, from: string, to: string): Promise<void> {
  await tx.update(track).set({ recordingId: to }).where(eq(track.recordingId, from));
  await tx.update(externalRef).set({ recordingId: to }).where(eq(externalRef.recordingId, from));
  await mergeReviews(tx, 'recording_id', from, to);
  const [credited] = await tx
    .select({ id: artistCredit.id })
    .from(artistCredit)
    .where(eq(artistCredit.recordingId, to))
    .limit(1);
  if (!credited) {
    await tx
      .update(artistCredit)
      .set({ recordingId: to })
      .where(eq(artistCredit.recordingId, from));
  }
  const [old] = await tx.delete(recording).where(eq(recording.id, from)).returning();
  if (!old) return;
  await tx
    .update(recording)
    .set({
      isrc: sql`coalesce(${recording.isrc}, ${old.isrc})`,
      mbid: sql`coalesce(${recording.mbid}, ${old.mbid}::uuid)`,
      title: sql`coalesce(nullif(${recording.title}, ''), ${old.title})`,
      durationMs: sql`coalesce(${recording.durationMs}, ${old.durationMs}::integer)`,
    })
    .where(eq(recording.id, to));
  const releases = await tx
    .selectDistinct({ id: track.releaseGroupId })
    .from(track)
    .where(eq(track.recordingId, to));
  await recalculate(
    tx,
    releases.map(({ id }) => id),
  );
}

/** `from` was only known by its Spotify id. Needs `lockCatalog`. */
export async function mergeArtists(tx: Tx, from: string, to: string): Promise<void> {
  await tx.update(externalRef).set({ artistId: to }).where(eq(externalRef.artistId, from));
  await mergeReviews(tx, 'artist_id', from, to);
  await tx.execute(sql`
    DELETE FROM artist_credit c USING artist_credit k
    WHERE c.artist_id = ${from} AND k.artist_id = ${to}
      AND (c.recording_id = k.recording_id OR c.release_group_id = k.release_group_id)`);
  await tx.update(artistCredit).set({ artistId: to }).where(eq(artistCredit.artistId, from));
  // Its genres go with it: they come from MusicBrainz, and this one was not matched.
  await tx.delete(artist).where(eq(artist.id, from));
}
