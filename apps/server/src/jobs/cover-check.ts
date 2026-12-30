import { and, asc, eq, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Db } from '../db/client.js';
import { releaseGroup } from '../db/schema.js';
import type { Covers } from '../modules/sync/covers.js';

const BATCH = 50;
const INTERVAL_MS = 1_000;

/**
 * Notes which records have a cover in Cover Art Archive, for the administrator to see the ones that
 * do not (ADM-6). Whether Spotify has one cannot be stored. A new cover can appear later, so the ones
 * without it are asked again after a month.
 */
export async function checkCovers(
  db: Db,
  covers: Pick<Covers, 'exists'>,
  signal: AbortSignal,
  intervalMs = INTERVAL_MS,
): Promise<void> {
  const rows = await db
    .selectDistinctOn([releaseGroup.mbid], { mbid: releaseGroup.mbid })
    .from(releaseGroup)
    .where(
      and(
        isNotNull(releaseGroup.mbid),
        or(
          isNull(releaseGroup.coverCheckedAt),
          and(
            eq(releaseGroup.hasCover, false),
            sql`${releaseGroup.coverCheckedAt} < now() - interval '30 days'`,
          ),
        ),
      ),
    )
    .orderBy(asc(releaseGroup.mbid))
    .limit(BATCH);
  for (const { mbid } of rows) {
    if (signal.aborted) return;
    const hasCover = await covers.exists(mbid!);
    // It is not answering: the rest waits for the next time.
    if (hasCover === undefined) return;
    await db
      .update(releaseGroup)
      .set({ hasCover, coverCheckedAt: sql`now()` })
      .where(eq(releaseGroup.mbid, mbid!));
    await sleep(intervalMs, undefined, { signal }).catch(() => undefined);
  }
}
