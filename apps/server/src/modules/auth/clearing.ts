import { type AnyColumn, count, eq, getTableName, ne, or, type SQL, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { Db } from '../../db/client.js';
import * as t from '../../db/schema.js';
import type { Accounts, Tx } from './accounts.js';
import type { AccountDeletion } from './deletion.js';

/** What `everything` empties. Without CASCADE, a table that is missing here makes it fail. */
export const EMPTIED = [
  t.review,
  t.reviewLike,
  t.reviewComment,
  t.contentReport,
  t.adminAction,
  t.userFollow,
  t.userBlock,
  t.searchHistory,
  t.recommendation,
  t.syncOp,
  t.invitation,
  t.verification,
  t.pendingConfirmation,
  t.artist,
  t.recording,
  t.distinctRecording,
  t.releaseGroup,
  t.track,
  t.externalRef,
  t.artistCredit,
  t.genre,
  t.resourceGenre,
] satisfies PgTable[];
/** Of the people, only the administrator stays. The settings are of the app, not test data. */
export const KEPT = [t.appUser, t.session, t.account, t.appSetting] satisfies PgTable[];

/** Rows by table, only of the ones that have any. */
export type Rows = Record<string, number>;

/** Everything a person did. Likes, comments and reports on their reviews go with the reviews. */
const activityOf = (id: string): [PgTable, SQL | undefined][] => {
  const is = (...columns: AnyColumn[]) => or(...columns.map((column) => eq(column, id)));
  return [
    [t.contentReport, is(t.contentReport.reporterId, t.contentReport.profileId)],
    [t.reviewLike, is(t.reviewLike.userId)],
    [t.reviewComment, is(t.reviewComment.userId)],
    [t.review, is(t.review.userId)],
    [t.userFollow, is(t.userFollow.followerId, t.userFollow.followedId)],
    [t.userBlock, is(t.userBlock.blockerId, t.userBlock.blockedId)],
    [t.searchHistory, is(t.searchHistory.userId)],
    [t.recommendation, is(t.recommendation.userId)],
    [t.syncOp, is(t.syncOp.userId)],
  ];
};

/** Removes test data. The account of the administrator always stays. */
export class Clearing {
  readonly #db: Db;
  readonly #accounts: Accounts;
  readonly #deletion: AccountDeletion;

  constructor(db: Db, accounts: Accounts, deletion: AccountDeletion) {
    this.#db = db;
    this.#accounts = accounts;
    this.#deletion = deletion;
  }

  async find(email: string) {
    const [user] = await this.#db
      .select({ id: t.appUser.id, username: t.appUser.username, role: t.appUser.role })
      .from(t.appUser)
      .where(eq(t.appUser.email, email.trim().toLowerCase()));
    return user;
  }

  countPerson(id: string): Promise<Rows> {
    return this.#count(activityOf(id));
  }

  countEverything(): Promise<Rows> {
    return this.#count([
      [t.appUser, ne(t.appUser.role, 'admin')],
      ...EMPTIED.map((table): [PgTable, undefined] => [table, undefined]),
    ]);
  }

  /** A guest goes with their account. Of the administrator, only what they did. */
  async person(user: { id: string; role: 'user' | 'admin' }): Promise<void> {
    if (user.role !== 'admin') {
      await this.#deletion.remove(user.id);
      return;
    }
    await this.#db.transaction(async (tx) => {
      for (const [table, where] of activityOf(user.id)) await tx.delete(table).where(where);
      await showProfile(tx);
    });
  }

  /** Running it again finishes one that failed halfway. */
  async everything(): Promise<void> {
    const guests = await this.#db
      .select({ id: t.appUser.id })
      .from(t.appUser)
      .where(ne(t.appUser.role, 'admin'));
    // One by one: it also deletes the photo, and a restored backup does not bring them back.
    for (const { id } of guests) await this.#deletion.remove(id);
    await this.#accounts.locked(async (tx) => {
      const names = EMPTIED.map((table) => sql.identifier(getTableName(table)));
      await tx.execute(sql`TRUNCATE ${sql.join(names, sql`, `)} RESTART IDENTITY`);
      await showProfile(tx);
      // Without the catalog there may be no queue yet.
      const { rows } = await tx.execute<{ exists: boolean }>(
        sql`SELECT to_regclass('pgboss.job') IS NOT NULL AS exists`,
      );
      if (rows[0]?.exists) await tx.execute(sql`DELETE FROM pgboss.job`);
    });
  }

  async #count(parts: [PgTable, SQL | undefined][]): Promise<Rows> {
    const found: Rows = {};
    for (const [table, where] of parts) {
      const [row] = await this.#db.select({ n: count() }).from(table).where(where);
      if (row!.n > 0) found[getTableName(table)] = row!.n;
    }
    return found;
  }
}

/** Only its report could show a hidden profile again, and that is gone. */
const showProfile = (tx: Tx) =>
  tx
    .update(t.appUser)
    .set({ hiddenReason: null, hiddenAt: null, hiddenSeenAt: null })
    .where(eq(t.appUser.role, 'admin'));
