import {
  type InvitationStatus,
  type RegistrationStatus,
  RESERVED_USERNAMES,
  TERMS_VERSION,
} from '@vynlist/shared';
import type { registerSchema } from '@vynlist/shared';
import { hashPassword } from 'better-auth/crypto';
import { and, count, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Db } from '../../db/client.js';
import {
  account,
  appSetting,
  appUser,
  invitation,
  pendingConfirmation,
  verification,
} from '../../db/schema.js';
import { AppError } from '../../lib/app-error.js';
import { createToken, hashToken } from '../../lib/tokens.js';
import { logAction } from '../admin/actions.js';

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const OPEN_KEY = 'registration.open';
/** Any fixed number: whoever changes the places or the emails takes this lock first. */
const PLACES_LOCK = 720_101;
export const PENDING_HOURS = 24;

const INVITATION_ERRORS = {
  unknown: 'Este enlace no es de una invitación. Revisá que esté completo.',
  expired: 'La invitación venció. Pedile otra a quien te invitó.',
  used: 'Esta invitación ya se usó. Cada una sirve para una sola cuenta.',
  revoked: 'Quien te invitó anuló esta invitación.',
} as const;

const usernameTaken = (username: string) =>
  new AppError(409, 'username_taken', `Ya hay alguien con @${username}. Probá con otro.`, {
    field: 'username',
  });
const emailTaken = () =>
  new AppError(409, 'email_taken', 'Ya hay una cuenta con ese email. Iniciá sesión.', {
    field: 'email',
  });

/** Live and not used by anyone, so it holds a place. */
export const holdsPlace = () =>
  and(
    isNull(invitation.usedBy),
    isNull(invitation.usedAt),
    isNull(invitation.revokedAt),
    eq(invitation.role, 'user'),
    gt(invitation.expiresAt, sql`now()`),
  );

/** Registrations nobody confirmed in time: they give their place back. */
export async function deleteUnconfirmed(db: Db | Tx): Promise<void> {
  await db
    .delete(appUser)
    .where(
      and(
        eq(appUser.emailVerified, false),
        lt(appUser.createdAt, sql`now() - make_interval(hours => ${PENDING_HOURS})`),
      ),
    );
}

export interface PendingUser {
  id: string;
  name: string;
  email: string;
}

export class Accounts {
  readonly #db: Db;
  readonly #maxGuests: number;

  constructor(db: Db, maxGuests: number) {
    this.#db = db;
    this.#maxGuests = maxGuests;
  }

  /** One at a time, so two people never take the last place. */
  locked<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
    return this.#db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${PLACES_LOCK})`);
      return work(tx);
    });
  }

  async places(db: Db | Tx = this.#db) {
    await deleteUnconfirmed(db);
    const [users] = await db.select({ n: count() }).from(appUser).where(eq(appUser.role, 'user'));
    const [invitations] = await db.select({ n: count() }).from(invitation).where(holdsPlace());
    const guests = users!.n;
    return {
      maxGuests: this.#maxGuests,
      guests,
      free: Math.max(0, this.#maxGuests - guests - invitations!.n),
    };
  }

  async isOpen(db: Db | Tx = this.#db): Promise<boolean> {
    const [row] = await db
      .select({ value: appSetting.value })
      .from(appSetting)
      .where(eq(appSetting.key, OPEN_KEY));
    return row?.value === true;
  }

  async setOpen(adminId: string, open: boolean): Promise<void> {
    await this.#db.transaction(async (tx) => {
      await tx
        .insert(appSetting)
        .values({ key: OPEN_KEY, value: open })
        .onConflictDoUpdate({
          target: appSetting.key,
          set: { value: open, updatedAt: sql`now()` },
        });
      await logAction(tx, adminId, open ? 'registration_opened' : 'registration_closed');
    });
  }

  async registrationStatus(): Promise<RegistrationStatus> {
    const [open, places] = await Promise.all([this.isOpen(), this.places()]);
    return { open, full: places.free === 0 };
  }

  async invitationStatus(token: string): Promise<InvitationStatus['status']> {
    await deleteUnconfirmed(this.#db);
    return (await this.#findInvitation(this.#db, token)).status;
  }

  async #findInvitation(db: Db | Tx, token: string) {
    const [row] = await db
      .select()
      .from(invitation)
      .where(eq(invitation.tokenHash, hashToken(token)));
    if (!row) return { status: 'unknown' as const };
    if (row.usedBy || row.usedAt) return { status: 'used' as const };
    if (row.revokedAt) return { status: 'revoked' as const };
    if (row.expiresAt <= new Date()) return { status: 'expired' as const };
    return { status: 'ok' as const, row };
  }

  /** Creates the account, still without a confirmed email, and takes its place. */
  async register(
    body: z.output<typeof registerSchema>,
  ): Promise<{ user: PendingUser; token: string }> {
    if (body.termsVersion !== TERMS_VERSION) {
      throw new AppError(
        409,
        'terms_changed',
        'Los términos cambiaron. Recargá la página para leer la versión nueva.',
      );
    }
    // Slow on purpose, so it goes before the lock.
    const password = await hashPassword(body.password);
    return this.locked(async (tx) => {
      await deleteUnconfirmed(tx);
      const found = body.invitation ? await this.#findInvitation(tx, body.invitation) : undefined;
      if (found && found.status !== 'ok') {
        throw new AppError(409, `invitation_${found.status}`, INVITATION_ERRORS[found.status]);
      }
      if (!found) {
        if (!(await this.isOpen(tx))) {
          throw new AppError(
            403,
            'invitation_required',
            'Para crear una cuenta hace falta una invitación.',
          );
        }
        if ((await this.places(tx)).free === 0) {
          throw new AppError(
            409,
            'no_places',
            'No quedan lugares. Quien administra la app puede avisarte si se libera uno.',
          );
        }
      }
      const [sameUsername] = await tx
        .select({ id: appUser.id })
        .from(appUser)
        .where(eq(appUser.username, body.username));
      if (sameUsername || RESERVED_USERNAMES.includes(body.username)) {
        throw usernameTaken(body.username);
      }
      await this.#checkEmail(tx, body.email);

      const [user] = await tx
        .insert(appUser)
        .values({
          username: body.username,
          name: body.name,
          email: body.email,
          role: found?.row.role ?? 'user',
          termsVersion: body.termsVersion,
          termsAcceptedAt: new Date(),
        })
        .returning({ id: appUser.id, name: appUser.name, email: appUser.email });
      await tx.insert(account).values({
        userId: user!.id,
        accountId: user!.id,
        providerId: 'credential',
        password,
      });
      if (found) {
        await tx
          .update(invitation)
          .set({ usedBy: user!.id })
          .where(eq(invitation.id, found.row.id));
      }
      return { user: user!, token: await this.#createPending(tx, user!.id) };
    });
  }

  async #checkEmail(tx: Tx, email: string): Promise<void> {
    const [same] = await tx
      .select({ id: appUser.id })
      .from(appUser)
      .where(eq(appUser.email, email));
    if (same) throw emailTaken();
  }

  async #createPending(db: Db | Tx, userId: string): Promise<string> {
    const token = createToken();
    await db.insert(pendingConfirmation).values({ tokenHash: hashToken(token), userId });
    return token;
  }

  /** For someone who wrote the right password and never confirmed the email. */
  async resumePending(email: string): Promise<{ user: PendingUser; token: string } | undefined> {
    const [user] = await this.#db
      .select({ id: appUser.id, name: appUser.name, email: appUser.email })
      .from(appUser)
      .where(and(eq(appUser.email, email), eq(appUser.emailVerified, false)));
    return user && { user, token: await this.#createPending(this.#db, user.id) };
  }

  async pendingUser(token: string | undefined): Promise<PendingUser> {
    const [user] = token
      ? await this.#db
          .select({ id: appUser.id, name: appUser.name, email: appUser.email })
          .from(pendingConfirmation)
          .innerJoin(appUser, eq(appUser.id, pendingConfirmation.userId))
          .where(
            and(
              eq(pendingConfirmation.tokenHash, hashToken(token)),
              eq(appUser.emailVerified, false),
              gt(appUser.createdAt, sql`now() - make_interval(hours => ${PENDING_HOURS})`),
            ),
          )
      : [];
    if (!user) {
      throw new AppError(
        401,
        'nothing_pending',
        'No hay un registro para confirmar. Iniciá sesión o empezá de nuevo.',
      );
    }
    return user;
  }

  async correctEmail(user: PendingUser, email: string): Promise<PendingUser> {
    if (email === user.email) return user;
    return this.locked(async (tx) => {
      await this.#checkEmail(tx, email);
      const [changed] = await tx
        .update(appUser)
        .set({ email, updatedAt: new Date() })
        .where(and(eq(appUser.id, user.id), eq(appUser.emailVerified, false)))
        .returning({ id: appUser.id, name: appUser.name, email: appUser.email });
      if (!changed) throw new AppError(409, 'already_confirmed', 'Ese email ya estaba confirmado.');
      return changed;
    });
  }

  async confirmed(userId: string): Promise<void> {
    await this.#db.transaction(async (tx) => {
      await tx
        .update(invitation)
        .set({ usedAt: new Date() })
        .where(and(eq(invitation.usedBy, userId), isNull(invitation.usedAt)));
      await tx.delete(pendingConfirmation).where(eq(pendingConfirmation.userId, userId));
    });
  }

  async acceptTerms(userId: string): Promise<void> {
    await this.#db
      .update(appUser)
      .set({ termsVersion: TERMS_VERSION, termsAcceptedAt: new Date(), updatedAt: new Date() })
      .where(eq(appUser.id, userId));
  }

  /** A new link cancels the ones sent before. Better Auth stores the user as their value. */
  async cancelResets(email: string): Promise<void> {
    const [user] = await this.#db
      .select({ id: appUser.id })
      .from(appUser)
      .where(eq(appUser.email, email));
    if (user) await this.#db.delete(verification).where(eq(verification.value, user.id));
  }
}
