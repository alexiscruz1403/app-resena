import { and, eq, isNull } from 'drizzle-orm';
import { createDb } from '../db/client.js';
import { appUser, invitation } from '../db/schema.js';
import { loadEnv } from '../env.js';
import { createInvitation } from '../modules/admin/invitations.js';
import { deleteUnconfirmed } from '../modules/auth/accounts.js';

/*
 * Prints the link to create the administrator, once:
 *   docker compose exec api node dist/cli/invite-admin.js
 */
const env = loadEnv();
const { pool, db } = createDb(env.DATABASE_URL, 1);
try {
  const url = await db.transaction(async (tx) => {
    await deleteUnconfirmed(tx);
    const [admin] = await tx
      .select({ id: appUser.id })
      .from(appUser)
      .where(eq(appUser.role, 'admin'));
    if (admin) return undefined;
    // Only the last link works.
    await tx
      .update(invitation)
      .set({ revokedAt: new Date() })
      .where(and(eq(invitation.role, 'admin'), isNull(invitation.revokedAt)));
    return createInvitation(tx, env.PUBLIC_URL, { role: 'admin' });
  });
  if (url) {
    console.log(url);
  } else {
    console.error('There is already an administrator.');
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
