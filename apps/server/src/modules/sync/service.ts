import type {
  Bundle,
  Offline,
  Review,
  ReviewPage,
  syncChangeSchema,
  SyncResult,
} from '@vynlist/shared';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import type { BaseLogger } from 'pino';
import type { z } from 'zod';
import type { Db } from '../../db/client.js';
import { appUser, review, userFollow } from '../../db/schema.js';
import { AppError } from '../../lib/app-error.js';
import { OfflineCatalog } from '../catalog/offline-catalog.js';
import type { OwnCatalog } from '../catalog/own-catalog.js';
import { ProviderDown } from '../catalog/providers/provider.js';
import type { Profiles } from '../profiles/service.js';
import { canSee } from '../profiles/visibility.js';
import type { Recommendations } from '../recommendations/service.js';
import type { ReviewReader } from '../reviews/reader.js';
import { type Reviews, VersionConflict } from '../reviews/service.js';
import { recentSearches } from '../searches/service.js';

type Change = z.output<typeof syncChangeSchema>;

/** What a device needs to work without a connection. Nothing here comes from Spotify. */
export class Synchronizer {
  readonly #db: Db;
  readonly #own: OwnCatalog;
  readonly #catalog: OfflineCatalog;
  readonly #reviews: Reviews;
  readonly #reader: ReviewReader;
  readonly #profiles: Profiles;
  readonly #recommendations: Recommendations;
  readonly #log: Pick<BaseLogger, 'error'>;

  /** `reader`, `profiles` and `recommendations` have to be the ones without Spotify. */
  constructor(parts: {
    db: Db;
    own: OwnCatalog;
    reviews: Reviews;
    reader: ReviewReader;
    profiles: Profiles;
    recommendations: Recommendations;
    log: Pick<BaseLogger, 'error'>;
  }) {
    this.#db = parts.db;
    this.#own = parts.own;
    this.#catalog = new OfflineCatalog(parts.own);
    this.#reviews = parts.reviews;
    this.#reader = parts.reader;
    this.#profiles = parts.profiles;
    this.#recommendations = parts.recommendations;
    this.#log = parts.log;
  }

  /** In order, each one on its own: a problem in one does not stop the others. */
  async apply(userId: string, changes: Change[]): Promise<SyncResult[]> {
    const results: SyncResult[] = [];
    for (const change of changes) results.push(await this.#applyOne(userId, change));
    return results;
  }

  async #applyOne(userId: string, change: Change): Promise<SyncResult> {
    const { opId, kind, id } = change;
    try {
      const saved =
        change.type === 'save'
          ? await this.#reviews.save(userId, kind, id, change)
          : await this.#reviews.remove(userId, kind, id, change);
      return { opId, status: 'applied', ...saved };
    } catch (error) {
      if (error instanceof VersionConflict) {
        const { current, sent, changedAt } = error;
        return {
          opId,
          status: 'conflict',
          current,
          sent,
          changedAt: changedAt?.toISOString() ?? null,
          releases:
            kind === 'recording'
              ? await this.#reviews.releasesWithSong(userId, id, {
                  current: current.score,
                  sent: sent.score,
                })
              : [],
        };
      }
      if (error instanceof AppError) {
        return { opId, status: 'rejected', error: error.code, message: error.message };
      }
      if (!(error instanceof ProviderDown)) this.#log.error(error);
      return { opId, status: 'retry' };
    }
  }

  /** Null when it no longer exists, or when MusicBrainz does not know it. */
  async bundle(userId: string, id: string): Promise<Bundle | null> {
    const [identity, found] = await Promise.all([
      this.#own.identity(id),
      this.#catalog.release(id),
    ]);
    if (!identity || !found) return null;
    const [own, reviews] = await Promise.all([
      this.#reviews.release(userId, id),
      this.#reader.ofResource(userId, 'release', id),
    ]);
    return {
      ids: identity.ids,
      release: found.data,
      own,
      reviews,
      pages: await this.#pages(userId, reviews.top),
      cover: identity.mbid !== null,
    };
  }

  async mbid(id: string): Promise<string | null> {
    return (await this.#own.identity(id))?.mbid ?? null;
  }

  async offline(userId: string, username: string): Promise<Offline> {
    const [rated, feed, searches, current, followed] = await Promise.all([
      this.#db
        .select({ id: review.id })
        .from(review)
        .where(and(eq(review.userId, userId), isNotNull(review.score), isNull(review.deletedAt)))
        .limit(1),
      this.#reader.feed(userId, undefined),
      recentSearches(this.#db, userId),
      this.#reader.current(userId),
      this.#db
        .select({ username: appUser.username })
        .from(userFollow)
        .innerJoin(appUser, eq(appUser.id, userFollow.followedId))
        .where(
          and(eq(userFollow.followerId, userId), eq(userFollow.status, 'accepted'), canSee(userId)),
        )
        .orderBy(asc(appUser.username)),
    ]);
    const profiles: Offline['profiles'] = [];
    // One at a time: it is not urgent, and the rest of the app shares the connections.
    for (const name of [username, ...followed.map((person) => person.username)]) {
      const found = await available(async () => ({
        profile: await this.#profiles.one(userId, name),
        reviews: await this.#reader.history(userId, name, undefined),
      }));
      if (found) profiles.push(found);
    }
    const reviews = [...feed.reviews, ...profiles.flatMap((person) => person.reviews.reviews)];
    return {
      rated: rated.length > 0,
      feed,
      profiles,
      pages: await this.#pages(userId, reviews),
      searches,
      current,
      recommendations: await this.#recommendations.of(userId),
    };
  }

  async #pages(userId: string, reviews: Review[]): Promise<ReviewPage[]> {
    const pages: ReviewPage[] = [];
    for (const id of new Set(reviews.map((one) => one.id))) {
      const page = await available(() => this.#reader.one(userId, id));
      if (page) pages.push(page);
    }
    return pages;
  }
}

/** Between two queries, a person can block the viewer or delete the review. */
async function available<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof AppError && error.status === 404) return null;
    throw error;
  }
}
