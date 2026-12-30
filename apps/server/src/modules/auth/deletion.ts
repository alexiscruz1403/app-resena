import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { verifyPassword } from 'better-auth/crypto';
import { and, eq } from 'drizzle-orm';
import type { BaseLogger } from 'pino';
import type { Db } from '../../db/client.js';
import { account, appUser, invitation, verification } from '../../db/schema.js';
import { AppError } from '../../lib/app-error.js';
import type { Limit } from '../../lib/limiter.js';
import type { Photos } from '../profiles/photos.js';
import type { Accounts } from './accounts.js';

/** Of every route that asks for the current password, so together they do not give more guesses. */
export const PASSWORD_LIMIT = { name: 'password', max: 5, seconds: 60 } satisfies Limit;

/** The backups last 30 days (`deploy/backup.sh`): after that none can bring an account back. */
const KEPT_MS = 40 * 86_400_000;
const LINE = /^([0-9a-f-]{36}) (\S+)$/;

/** Deletes an account and everything that is of that person (PER-7). */
export class AccountDeletion {
  readonly #parts: {
    db: Db;
    accounts: Accounts;
    photos: Photos;
    filesDir: string;
    log: Pick<BaseLogger, 'info' | 'error'>;
  };
  readonly #list: string;

  constructor(parts: {
    db: Db;
    accounts: Accounts;
    photos: Photos;
    filesDir: string;
    log: Pick<BaseLogger, 'info' | 'error'>;
  }) {
    this.#parts = parts;
    this.#list = join(parts.filesDir, 'deleted-accounts.txt');
  }

  /** The one of whoever asks. An open session is not enough. */
  async own(user: { id: string; role: string }, password: string): Promise<void> {
    if (user.role === 'admin') {
      throw new AppError(
        403,
        'admin_account',
        'La cuenta de administración no se elimina desde la app.',
      );
    }
    const [credential] = await this.#parts.db
      .select({ hash: account.password })
      .from(account)
      .where(and(eq(account.userId, user.id), eq(account.providerId, 'credential')));
    if (!credential?.hash || !(await verifyPassword({ hash: credential.hash, password }))) {
      throw new AppError(400, 'wrong_password', 'No es tu contraseña actual. Escribila de nuevo.', {
        field: 'password',
      });
    }
    await this.remove(user.id);
  }

  /** False when it was not there. */
  async remove(id: string): Promise<boolean> {
    const { accounts, photos, log } = this.#parts;
    const deleted = await accounts.locked(async (tx) => {
      // The note usually has the name of the person.
      await tx.update(invitation).set({ note: null }).where(eq(invitation.usedBy, id));
      await tx.delete(verification).where(eq(verification.value, id));
      // The rest goes with it: every table that is of a person says so in its foreign key.
      const [row] = await tx
        .delete(appUser)
        .where(eq(appUser.id, id))
        .returning({ image: appUser.image });
      return row;
    });
    if (!deleted) return false;
    if (deleted.image) {
      await photos.remove(deleted.image).catch((error: unknown) => {
        log.error({ err: error }, 'the photo of a deleted account is still there');
      });
    }
    await this.#note(id).catch((error: unknown) => {
      log.error({ err: error }, 'deleted account not noted: a restored backup would bring it back');
    });
    log.info('account deleted');
    return true;
  }

  /** After restoring the database, deletes again the accounts that came back. */
  async repeat(): Promise<number> {
    let count = 0;
    for (const { id } of await this.#noted()) if (await this.remove(id)) count++;
    return count;
  }

  /** Outside the database, so restoring it does not lose the list. Only has identifiers. */
  async #note(id: string): Promise<void> {
    await mkdir(this.#parts.filesDir, { recursive: true });
    const before = await this.#noted();
    const recent = before.filter(({ at }) => Date.now() - at.getTime() < KEPT_MS);
    if (recent.length < before.length) {
      const temporary = `${this.#list}.tmp`;
      await writeFile(temporary, recent.map(toLine).join(''));
      await rename(temporary, this.#list);
    }
    await appendFile(this.#list, toLine({ id, at: new Date() }));
  }

  async #noted(): Promise<{ id: string; at: Date }[]> {
    const text = await readFile(this.#list, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '';
      throw error;
    });
    return text.split('\n').flatMap((line) => {
      const match = LINE.exec(line);
      return match ? [{ id: match[1]!, at: new Date(match[2]!) }] : [];
    });
  }
}

const toLine = ({ id, at }: { id: string; at: Date }) => `${id} ${at.toISOString()}\n`;
