import type { Registration } from '@vinlist/shared';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { invitation } from '../../db/schema.js';
import { AppError, notFound } from '../../lib/app-error.js';
import { createToken, hashToken } from '../../lib/tokens.js';
import type { Accounts, Tx } from '../auth/accounts.js';
import { logAction } from './actions.js';

const DAYS = 7;

/** After the #, the token never reaches a server nor its logs. */
export async function createInvitation(
  db: Db | Tx,
  publicUrl: string,
  values: Pick<typeof invitation.$inferInsert, 'role' | 'createdBy' | 'note'>,
): Promise<string> {
  const token = createToken();
  await db.insert(invitation).values({
    ...values,
    tokenHash: hashToken(token),
    expiresAt: new Date(Date.now() + DAYS * 86_400_000),
  });
  return `${new URL('/invite', publicUrl).href}#${token}`;
}

export class Invitations {
  readonly #db: Db;
  readonly #accounts: Accounts;
  readonly #publicUrl: string;

  constructor(db: Db, accounts: Accounts, publicUrl: string) {
    this.#db = db;
    this.#accounts = accounts;
    this.#publicUrl = publicUrl;
  }

  async registration(): Promise<Registration> {
    const [open, places, rows] = await Promise.all([
      this.#accounts.isOpen(),
      this.#accounts.places(),
      this.#db
        .select()
        .from(invitation)
        .where(
          and(
            eq(invitation.role, 'user'),
            isNull(invitation.usedBy),
            isNull(invitation.usedAt),
            isNull(invitation.revokedAt),
          ),
        )
        .orderBy(desc(invitation.createdAt)),
    ]);
    const now = new Date();
    return {
      open,
      ...places,
      invitations: rows.map(({ id, note, expiresAt }) => ({
        id,
        note,
        expiresAt: expiresAt.toISOString(),
        expired: expiresAt <= now,
      })),
    };
  }

  create(createdBy: string, note: string | undefined): Promise<string> {
    return this.#accounts.locked(async (tx) => {
      if ((await this.#accounts.places(tx)).free === 0) {
        throw new AppError(
          409,
          'no_places',
          'No quedan lugares. Anulá una invitación para liberar uno.',
        );
      }
      await logAction(tx, createdBy, 'invitation_created');
      return createInvitation(tx, this.#publicUrl, { createdBy, note: note || null });
    });
  }

  /** The link says that it was cancelled, so the row stays. */
  async revoke(adminId: string, id: string): Promise<void> {
    await this.#db.transaction(async (tx) => {
      const [row] = await tx
        .update(invitation)
        .set({ revokedAt: new Date() })
        .where(and(eq(invitation.id, id), isNull(invitation.usedBy), isNull(invitation.usedAt)))
        .returning({ id: invitation.id });
      if (!row) throw notFound('Esa invitación ya se usó.');
      await logAction(tx, adminId, 'invitation_revoked', { invitationId: id });
    });
  }
}
