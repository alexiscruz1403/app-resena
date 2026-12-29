import { and, eq, lt, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { adminAction, contentReport, session, verification } from '../../db/schema.js';
import { clearReactions, deletedForGood } from '../reviews/service.js';
import { deleteUnconfirmed } from './accounts.js';

const YEAR_AGO = sql`now() - interval '1 year'`;

/** What expired is personal data nobody needs any more. */
export async function deleteExpired(db: Db): Promise<void> {
  await deleteUnconfirmed(db);
  await db.delete(session).where(lt(session.expiresAt, sql`now()`));
  await db.delete(verification).where(lt(verification.expiresAt, sql`now()`));
  await clearReactions(db, deletedForGood);
  // What is still hidden keeps its report, which is what shows it again.
  await db
    .delete(contentReport)
    .where(and(eq(contentReport.status, 'dismissed'), lt(contentReport.resolvedAt, YEAR_AGO)));
  await db.delete(adminAction).where(lt(adminAction.createdAt, YEAR_AGO));
}
