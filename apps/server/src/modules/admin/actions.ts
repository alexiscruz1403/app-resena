import type { AdminActionKind, AdminActions } from '@vynlist/shared';
import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { type ActionTarget, adminAction } from '../../db/schema.js';
import type { Tx } from '../catalog/recordings.js';

const LAST = 30;

/** In the transaction of the change, so there is never one without the other (ADM-11). */
export async function logAction(
  tx: Tx,
  adminId: string,
  action: AdminActionKind,
  target: ActionTarget = {},
): Promise<void> {
  await tx.insert(adminAction).values({ adminId, action, target });
}

/** The log only has identifiers: the names are the ones of now. */
export async function lastActions(db: Db): Promise<AdminActions> {
  const { rows } = await db.execute<{
    id: string;
    action: AdminActionKind;
    createdAt: string;
    content: AdminActions['actions'][number]['content'];
    username: string | null;
    title: string | null;
  }>(sql`
    SELECT a.id, a.action, a.created_at AS "createdAt", a.target->>'content' AS content,
      u.username, coalesce(g.title, nullif(c.title, '')) AS title
    FROM admin_action a
    LEFT JOIN app_user u ON u.id = (a.target->>'userId')::uuid
    LEFT JOIN release_group g ON g.id = (a.target->>'releaseId')::uuid
    LEFT JOIN recording c ON c.id = (a.target->>'recordingId')::uuid
    ORDER BY a.created_at DESC, a.id LIMIT ${LAST}`);
  return {
    actions: rows.map(({ createdAt, ...row }) => ({
      ...row,
      createdAt: new Date(createdAt).toISOString(),
    })),
  };
}
