import { lt, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { session, verification } from '../../db/schema.js';
import { deleteUnconfirmed } from './accounts.js';

/** What expired is personal data nobody needs any more. */
export async function deleteExpired(db: Db): Promise<void> {
  await deleteUnconfirmed(db);
  await db.delete(session).where(lt(session.expiresAt, sql`now()`));
  await db.delete(verification).where(lt(verification.expiresAt, sql`now()`));
}
