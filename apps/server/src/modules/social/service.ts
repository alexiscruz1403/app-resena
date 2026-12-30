import type { Followers, FollowState, Person, PersonCard } from '@vinlist/shared';
import { and, asc, desc, eq, ne, or, type SQL, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db } from '../../db/client.js';
import { appUser, userBlock, userFollow } from '../../db/schema.js';
import { AppError, notFound } from '../../lib/app-error.js';
import type { Tx } from '../catalog/recordings.js';
import { contains } from '../catalog/own-catalog.js';
import { photoUrl } from '../profiles/me.js';
import { canFind, canSee } from '../profiles/visibility.js';

const PEOPLE = 20;
const ACCENTS = ['áàäâãéèëêíìïîóòöôõúùüûñç', 'aaaaaeeeeiiiiooooouuuunc'] as const;

export const cardColumns = {
  username: appUser.username,
  name: appUser.name,
  image: appUser.image,
};
export const toCard = (row: { username: string; name: string; image: string | null }) =>
  ({
    username: row.username,
    name: row.name,
    photo: photoUrl(row.image),
  }) satisfies PersonCard;

/** What the viewer has with each person. */
export const followOf = (viewerId: string) => sql<FollowState>`coalesce((
  SELECT CASE f.status WHEN 'accepted' THEN 'following' ELSE 'pending' END
  FROM user_follow f WHERE f.follower_id = ${viewerId}::uuid AND f.followed_id = app_user.id
), 'none')`;

const personColumns = (viewerId: string) => ({
  ...cardColumns,
  isPublic: appUser.isPublic,
  isMe: sql<boolean>`app_user.id = ${viewerId}::uuid`,
  follow: followOf(viewerId),
});
type PersonRow = Omit<Person, 'photo'> & { image: string | null };
const toPerson = ({ image, ...row }: PersonRow): Person => ({ ...row, photo: photoUrl(image) });

export const unavailable = () => notFound('Este perfil no está disponible.');

export class Social {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /** Without a text, people the viewer could start following (FEED-3). */
  async search(viewerId: string, q: string): Promise<Person[]> {
    const text = q.replace(/^@/, '').toLowerCase();
    const plain = (value: SQL) => sql`translate(lower(${value}), ${ACCENTS[0]}, ${ACCENTS[1]})`;
    const matches = text
      ? or(
          sql`${appUser.username} LIKE ${contains(text)}`,
          sql`${plain(sql`${appUser.name}`)} LIKE ${plain(sql`${contains(text)}`)}`,
        )
      : sql`${followOf(viewerId)} = 'none'`;
    const rows = await this.#db
      .select(personColumns(viewerId))
      .from(appUser)
      .where(and(matches, canFind(viewerId), ne(appUser.id, viewerId)))
      .orderBy(
        desc(sql`${appUser.username} = ${text}`),
        ...(text ? [] : [desc(appUser.isPublic)]),
        asc(sql`lower(${appUser.name})`),
        asc(appUser.username),
      )
      .limit(PEOPLE);
    return rows.map(toPerson);
  }

  async follow(viewerId: string, username: string): Promise<FollowState> {
    return this.#db.transaction(async (tx) => {
      const id = await this.#other(tx, viewerId, username);
      await lockPair(tx, viewerId, id);
      // Its privacy cannot change until this ends: becoming public accepts the requests.
      const [person] = await tx
        .select({ isPublic: appUser.isPublic })
        .from(appUser)
        .where(and(eq(appUser.id, id), canFind(viewerId)))
        .for('share');
      if (!person) throw unavailable();
      await tx
        .insert(userFollow)
        .values({
          followerId: viewerId,
          followedId: id,
          status: person.isPublic ? 'accepted' : 'pending',
          acceptedAt: person.isPublic ? new Date() : null,
        })
        .onConflictDoNothing();
      const [row] = await tx
        .select({ status: userFollow.status })
        .from(userFollow)
        .where(and(eq(userFollow.followerId, viewerId), eq(userFollow.followedId, id)));
      return row!.status === 'accepted' ? 'following' : 'pending';
    });
  }

  /** Also cancels a request. */
  async unfollow(viewerId: string, username: string): Promise<void> {
    await this.#db
      .delete(userFollow)
      .where(and(eq(userFollow.followerId, viewerId), sql`followed_id = ${this.#idOf(username)}`));
  }

  async requests(viewerId: string): Promise<PersonCard[]> {
    const rows = await this.#db
      .select(cardColumns)
      .from(userFollow)
      .innerJoin(appUser, eq(appUser.id, userFollow.followerId))
      .where(
        and(
          eq(userFollow.followedId, viewerId),
          eq(userFollow.status, 'pending'),
          canFind(viewerId),
        ),
      )
      .orderBy(asc(userFollow.createdAt));
    return rows.map(toCard);
  }

  async accept(viewerId: string, username: string): Promise<void> {
    const rows = await this.#db
      .update(userFollow)
      .set({ status: 'accepted', acceptedAt: new Date() })
      .where(this.#from(viewerId, username, 'pending'))
      .returning({ id: userFollow.followerId });
    if (rows.length === 0) throw notFound('Esa solicitud ya no está.');
  }

  /** Nobody tells the other person. */
  async reject(viewerId: string, username: string): Promise<void> {
    await this.#db.delete(userFollow).where(this.#from(viewerId, username, 'pending'));
  }

  async removeFollower(viewerId: string, username: string): Promise<void> {
    await this.#db.delete(userFollow).where(this.#from(viewerId, username, 'accepted'));
  }

  #from(viewerId: string, username: string, status: 'pending' | 'accepted') {
    return and(
      eq(userFollow.followedId, viewerId),
      eq(userFollow.status, status),
      sql`follower_id = ${this.#idOf(username)}`,
    );
  }

  async list(
    viewerId: string,
    username: string,
    which: 'followers' | 'following',
  ): Promise<Followers> {
    const [owner] = await this.#db
      .select({ ...cardColumns, id: appUser.id })
      .from(appUser)
      .where(and(eq(appUser.username, username), canSee(viewerId)));
    if (!owner) throw notFound('Esta lista no está disponible.');
    const [mine, other] =
      which === 'followers'
        ? [userFollow.followedId, userFollow.followerId]
        : [userFollow.followerId, userFollow.followedId];
    const [rows, counts] = await Promise.all([
      this.#db
        .select(personColumns(viewerId))
        .from(userFollow)
        .innerJoin(appUser, eq(appUser.id, other))
        .where(and(eq(mine, owner.id), eq(userFollow.status, 'accepted'), canFind(viewerId)))
        .orderBy(desc(userFollow.acceptedAt), asc(appUser.username)),
      this.counts(viewerId, owner.id),
    ]);
    return {
      owner: toCard(owner),
      isMe: owner.id === viewerId,
      counts,
      people: rows.map(toPerson),
    };
  }

  /** Without the people the viewer cannot find, so they match the lists. */
  async counts(viewerId: string, userId: string) {
    const count = async (mine: 'followed_id' | 'follower_id', other: typeof mine) => {
      const { rows } = await this.#db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM user_follow x
        JOIN app_user ON app_user.id = x.${sql.identifier(other)}
        WHERE x.${sql.identifier(mine)} = ${userId} AND x.status = 'accepted'
          AND ${canFind(viewerId)}`);
      return rows[0]!.n;
    };
    const [followers, following] = await Promise.all([
      count('followed_id', 'follower_id'),
      count('follower_id', 'followed_id'),
    ]);
    return { followers, following };
  }

  /** Without the photo: it cannot be opened while they are blocked. */
  async blocked(viewerId: string): Promise<PersonCard[]> {
    const rows = await this.#db
      .select(cardColumns)
      .from(userBlock)
      .innerJoin(appUser, eq(appUser.id, userBlock.blockedId))
      .where(eq(userBlock.blockerId, viewerId))
      .orderBy(asc(sql`lower(${appUser.name})`));
    return rows.map((row) => toCard({ ...row, image: null }));
  }

  /** Also ends what followed one to the other (BLO-6). */
  async block(viewerId: string, username: string): Promise<void> {
    await this.#db.transaction(async (tx) => {
      const id = await this.#other(tx, viewerId, username);
      await lockPair(tx, viewerId, id);
      const mine = and(eq(userBlock.blockerId, viewerId), eq(userBlock.blockedId, id));
      const [already] = await tx.select().from(userBlock).where(mine);
      if (already) return;
      const [person] = await tx
        .select({ id: appUser.id })
        .from(appUser)
        .where(and(eq(appUser.id, id), canFind(viewerId)));
      if (!person) throw unavailable();
      await tx.insert(userBlock).values({ blockerId: viewerId, blockedId: id });
      await tx
        .delete(userFollow)
        .where(
          or(
            and(eq(userFollow.followerId, viewerId), eq(userFollow.followedId, id)),
            and(eq(userFollow.followerId, id), eq(userFollow.followedId, viewerId)),
          ),
        );
    });
  }

  async unblock(viewerId: string, username: string): Promise<void> {
    await this.#db
      .delete(userBlock)
      .where(and(eq(userBlock.blockerId, viewerId), sql`blocked_id = ${this.#idOf(username)}`));
  }

  async #other(tx: Tx, viewerId: string, username: string): Promise<string> {
    const [person] = await tx
      .select({ id: appUser.id })
      .from(appUser)
      .where(eq(appUser.username, username));
    if (!person) throw unavailable();
    if (person.id === viewerId) {
      throw new AppError(400, 'own_profile', 'Este es tu propio perfil.');
    }
    return person.id;
  }

  #idOf(username: string): SQL {
    const person = alias(appUser, 'person');
    return sql`(${this.#db
      .select({ id: person.id })
      .from(person)
      .where(eq(person.username, username))})`;
  }
}

/** Following and blocking at the same time would leave both. */
async function lockPair(tx: Tx, a: string, b: string): Promise<void> {
  const pair = [a, b].sort().join();
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${pair}, 0))`);
}
