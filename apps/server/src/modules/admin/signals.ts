import { inArray, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { appSetting } from '../../db/schema.js';

/** The worker writes it while it works. */
const WORKER_KEY = 'worker.seen';
/** `deploy/backup.sh` writes it when both files are uploaded. */
const BACKUP_KEY = 'backup.last';
const WORKER_MINUTES = 3;
/** One a day, with room for a slow one. */
const BACKUP_HOURS = 26;

export interface Signal {
  at: Date | null;
  /** Too long ago. */
  late: boolean;
}

export async function workerSeen(db: Db): Promise<void> {
  await db
    .insert(appSetting)
    .values({ key: WORKER_KEY, value: true })
    .onConflictDoUpdate({ target: appSetting.key, set: { updatedAt: sql`now()` } });
}

export async function readSignals(db: Db): Promise<{ worker: Signal; backup: Signal }> {
  const rows = await db
    .select({
      key: appSetting.key,
      at: appSetting.updatedAt,
      minutes: sql<number>`extract(epoch FROM now() - ${appSetting.updatedAt})::float8 / 60`,
    })
    .from(appSetting)
    .where(inArray(appSetting.key, [WORKER_KEY, BACKUP_KEY]));
  const signal = (key: string, minutes: number): Signal => {
    const row = rows.find((candidate) => candidate.key === key);
    return { at: row?.at ?? null, late: !!row && row.minutes > minutes };
  };
  return {
    worker: signal(WORKER_KEY, WORKER_MINUTES),
    backup: signal(BACKUP_KEY, BACKUP_HOURS * 60),
  };
}

/** Of the last day: pg-boss deletes them after that. */
export async function failedJobs(db: Db): Promise<number> {
  const { rows } = await db.execute<{ exists: boolean }>(
    sql`SELECT to_regclass('pgboss.job') IS NOT NULL AS exists`,
  );
  // Without the catalog there may be no queue yet.
  if (!rows[0]?.exists) return 0;
  const found = await db.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM pgboss.job
    WHERE state = 'failed' AND completed_on > now() - interval '1 day'`);
  return found.rows[0]!.n;
}
