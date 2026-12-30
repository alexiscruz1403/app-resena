import type { Me, PersonCard, Profile } from '@vinlist/shared';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { appUser, userFollow } from '../../db/schema.js';
import { AppError } from '../../lib/app-error.js';
import type { ReviewReader } from '../reviews/reader.js';
import { cardColumns, followOf, type Social, toCard, unavailable } from '../social/service.js';
import { toMe } from './me.js';
import { canFind, canSee, notBlocked } from './visibility.js';

type Changes = Partial<Pick<typeof appUser.$inferInsert, 'name' | 'bio' | 'isPublic' | 'image'>>;

export class Profiles {
  readonly #db: Db;
  readonly #social: Social;
  readonly #reviews: ReviewReader | undefined;

  /** `reviews` is missing while the catalog is closed. */
  constructor(db: Db, social: Social, reviews: ReviewReader | undefined) {
    this.#db = db;
    this.#social = social;
    this.#reviews = reviews;
  }

  async one(viewerId: string, username: string): Promise<Profile> {
    const [found] = await this.#db
      .select({
        ...cardColumns,
        id: appUser.id,
        bio: appUser.bio,
        isPublic: appUser.isPublic,
        hidden: sql<boolean>`${appUser.hiddenReason} IS NOT NULL`,
        follow: followOf(viewerId),
        followsMe: sql<boolean>`EXISTS (
          SELECT 1 FROM user_follow f WHERE f.follower_id = app_user.id
            AND f.followed_id = ${viewerId}::uuid AND f.status = 'accepted')`,
        iBlocked: sql<boolean>`EXISTS (
          SELECT 1 FROM user_block b
          WHERE b.blocker_id = ${viewerId}::uuid AND b.blocked_id = app_user.id)`,
        full: sql<boolean>`${canSee(viewerId)}`,
        found: sql<boolean>`${canFind(viewerId)}`,
      })
      .from(appUser)
      .where(eq(appUser.username, username));
    if (!found) throw unavailable();
    if (found.iBlocked) return { access: 'blocked', ...toCard({ ...found, image: null }) };
    if (!found.found) throw unavailable();
    const { follow, followsMe } = found;
    if (!found.full) return { access: 'limited', ...toCard(found), follow, followsMe };
    const [counts, reviews, ranked] = await Promise.all([
      this.#social.counts(viewerId, found.id),
      this.#reviews?.count(viewerId, found.id) ?? 0,
      this.#reviews?.bestAndWorst(viewerId, found.id) ?? { best: [], worst: [] },
    ]);
    return {
      access: 'full',
      ...toCard(found),
      follow,
      followsMe,
      bio: found.bio,
      isPublic: found.isPublic,
      isMe: found.id === viewerId,
      hidden: found.hidden,
      counts: { reviews, ...counts },
      ...ranked,
    };
  }

  /** What a visitor sees, and what a shared link shows (PER-6). */
  async public(username: string): Promise<{ card: PersonCard; image: string | null } | null> {
    const [found] = await this.#db
      .select(cardColumns)
      .from(appUser)
      .where(
        and(
          eq(appUser.username, username),
          eq(appUser.isPublic, true),
          eq(appUser.emailVerified, true),
          isNull(appUser.hiddenReason),
        ),
      );
    if (!found) return null;
    const photo = found.image && `/api/public/profiles/${username}/photo?v=${found.image}`;
    return { card: { ...toCard(found), photo }, image: found.image };
  }

  /** Administrators also review what a person who blocked them has. */
  async canOpenPhoto(viewer: { id: string; role: string }, name: string): Promise<boolean> {
    const [found] = await this.#db
      .select({ id: appUser.id })
      .from(appUser)
      .where(
        and(eq(appUser.image, name), viewer.role === 'admin' ? undefined : notBlocked(viewer.id)),
      );
    return found !== undefined;
  }

  update(id: string, changes: Changes): Promise<Me> {
    return this.#db.transaction(async (tx) => {
      // Whoever is asking to follow or hiding the profile waits.
      const [before] = await tx
        .select({ isPublic: appUser.isPublic, hidden: appUser.hiddenReason })
        .from(appUser)
        .where(eq(appUser.id, id))
        .for('no key update');
      const { isPublic } = changes;
      if (isPublic !== undefined && isPublic !== before!.isPublic && before!.hidden !== null) {
        throw new AppError(
          409,
          'profile_hidden',
          'La administración ocultó tu perfil. Hasta que lo revise, no podés cambiarlo.',
        );
      }
      const [user] = await tx
        .update(appUser)
        .set({ ...changes, updatedAt: new Date() })
        .where(eq(appUser.id, id))
        .returning();
      if (isPublic) {
        await tx
          .update(userFollow)
          .set({ status: 'accepted', acceptedAt: new Date() })
          .where(and(eq(userFollow.followedId, id), eq(userFollow.status, 'pending')));
      }
      return toMe(user!);
    });
  }
}
