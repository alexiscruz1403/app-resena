import { eq, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { artistCredit, externalRef, recording, track } from '../../db/schema.js';

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

/** Two rows were the same song. `to` keeps what it knows and takes what only `from` had. */
export async function mergeRecordings(tx: Tx, from: string, to: string): Promise<void> {
  await tx.update(track).set({ recordingId: to }).where(eq(track.recordingId, from));
  await tx.update(externalRef).set({ recordingId: to }).where(eq(externalRef.recordingId, from));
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
}
