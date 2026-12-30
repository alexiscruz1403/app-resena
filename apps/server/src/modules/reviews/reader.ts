import type {
  Comment,
  CurrentRelease,
  RankedRelease,
  ResourceReviews,
  Review,
  ReviewList,
  ReviewPage,
  ReviewSong,
  Track,
} from '@vinlist/shared';
import { FEED_PAGE } from '@vinlist/shared';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { appUser, review, reviewComment, reviewLike } from '../../db/schema.js';
import { AppError, notFound } from '../../lib/app-error.js';
import { ProviderDown } from '../catalog/providers/provider.js';
import type { CatalogResult, ReviewCatalog } from '../catalog/service.js';
import { canSee, notBlocked } from '../profiles/visibility.js';
import { cardColumns, toCard } from '../social/service.js';
import {
  findResource,
  identifiersOf,
  knownSongs,
  numberOrNull,
  publicId,
  type Reviews,
} from './service.js';

const TOP = 5;

export const visibleComment = (viewerId: string): SQL => sql`(
  review_comment.user_id = ${viewerId}::uuid
  OR (review_comment.hidden_reason IS NULL AND ${notBlocked(viewerId, sql`review_comment.user_id`)})
)`;

/** The rest of the rule is in `canSee`: this one is for the review itself. */
export const visibleReview = (viewerId: string): SQL => sql`(
  review.deleted_at IS NULL
  AND (review.hidden_reason IS NULL OR review.user_id = ${viewerId}::uuid)
  AND ${canSee(viewerId)}
)`;

const likesOf = (viewerId: string) => sql<number>`(
  SELECT count(*)::int FROM review_like l
  WHERE l.review_id = review.id AND ${notBlocked(viewerId, sql`l.user_id`)}
)`;

/** A JavaScript date only has milliseconds: two reviews could have the same place. */
const PLACE = sql<
  string | null
>`to_char(review.published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '_' || review.id`;

const unavailable = () => notFound('Esta reseña no está disponible.');

type Row = typeof review.$inferSelect;
interface Found {
  row: Row;
  username: string;
  name: string;
  image: string | null;
  likes: number;
  liked: boolean;
  comments: number;
  place: string | null;
}

/** The reviews as others see them. What a person has of their own is in `Reviews`. */
export class ReviewReader {
  readonly #db: Db;
  readonly #catalog: ReviewCatalog;
  readonly #own: Reviews;

  /** Without Spotify, `catalog` is an `OfflineCatalog`: a device can only keep our own data. */
  constructor(db: Db, catalog: ReviewCatalog, own: Reviews) {
    this.#db = db;
    this.#catalog = catalog;
    this.#own = own;
  }

  /** The same answer when it does not exist and when the viewer cannot see it. */
  async one(viewerId: string, id: string): Promise<ReviewPage> {
    const [found] = await this.#select(viewerId).where(
      and(eq(review.id, id), visibleReview(viewerId)),
    );
    if (!found) throw unavailable();
    const { row } = found;
    const { resource, tracks } = await this.#resource(row);
    const [item, songs, comments] = await Promise.all([
      this.#item(viewerId, found, resource),
      row.releaseGroupId ? this.#songs(viewerId, row.userId, resource.id, tracks) : null,
      this.#comments(viewerId, id),
    ]);
    return { ...item, songs, comments };
  }

  /** Of the people the viewer follows, from the newest one (SPEC 10.3). */
  feed(viewerId: string, after: string | undefined): Promise<ReviewList> {
    return this.#page(
      viewerId,
      after,
      sql`review.hidden_reason IS NULL AND EXISTS (
        SELECT 1 FROM user_follow f
        WHERE f.follower_id = ${viewerId}::uuid AND f.followed_id = review.user_id
          AND f.status = 'accepted')`,
    );
  }

  async history(
    viewerId: string,
    username: string,
    after: string | undefined,
  ): Promise<ReviewList> {
    const [author] = await this.#db
      .select({ id: appUser.id })
      .from(appUser)
      .where(and(eq(appUser.username, username), canSee(viewerId)));
    if (!author) throw notFound('Este perfil no está disponible.');
    return this.#page(viewerId, after, eq(review.userId, author.id));
  }

  /** A new review never moves the ones that are still to come. */
  async #page(viewerId: string, after: string | undefined, which: SQL): Promise<ReviewList> {
    const [date, id] = after?.split('_') ?? [];
    const rows = await this.#select(viewerId)
      .where(
        and(
          which,
          isNotNull(review.publishedAt),
          visibleReview(viewerId),
          after === undefined
            ? undefined
            : sql`(review.published_at, review.id) < (${date}::timestamptz, ${id}::uuid)`,
        ),
      )
      .orderBy(desc(review.publishedAt), desc(review.id))
      // One more, to know if there are others.
      .limit(FEED_PAGE + 1);
    const page = rows.slice(0, FEED_PAGE);
    return {
      reviews: await this.#items(viewerId, page),
      next: rows.length > page.length ? page.at(-1)!.place : null,
    };
  }

  /** The average of everyone and the reviews with more likes. */
  async ofResource(
    viewerId: string,
    kind: 'release' | 'artist',
    id: string,
  ): Promise<ResourceReviews> {
    const resourceId = await findResource(this.#db, kind, id);
    if (!resourceId) {
      return {
        average: kind === 'release' ? await this.#averageOfUnregistered(id) : null,
        top: [],
      };
    }
    const [average, top] = await Promise.all([
      kind === 'release'
        ? this.#averageOfRelease(sql`
            SELECT DISTINCT recording_id AS id FROM track WHERE release_group_id = ${resourceId}`)
        : this.#average(sql`
            SELECT score FROM review
            WHERE artist_id = ${resourceId} AND score IS NOT NULL AND deleted_at IS NULL`),
      this.#select(viewerId)
        .where(
          and(
            eq(kind === 'release' ? review.releaseGroupId : review.artistId, resourceId),
            ne(review.userId, viewerId),
            isNotNull(review.body),
            isNotNull(review.publishedAt),
            visibleReview(viewerId),
          ),
        )
        .orderBy(desc(likesOf(viewerId)), desc(review.publishedAt), desc(review.id))
        .limit(TOP),
    ]);
    return { average, top: await this.#items(viewerId, top) };
  }

  /** Nobody opened it to rate it, but its songs can have a score from another record. */
  async #averageOfUnregistered(id: string) {
    const { tracks } = await identifiersOf(this.#catalog, id);
    const { rows } = await this.#db.execute<{ id: string }>(
      sql`SELECT k.id FROM ${knownSongs(tracks)} k`,
    );
    if (rows.length < tracks.length) return null;
    return this.#averageOfRelease(sql`SELECT DISTINCT k.id FROM ${knownSongs(tracks)} k`);
  }

  /**
   * From the scores of the songs, not from the reviews of the record: whoever rated them all from
   * another one also counts. Private profiles, blocks and hidden reviews change nothing.
   */
  #averageOfRelease(songs: SQL) {
    return this.#average(sql`
      SELECT round(avg(r.score), 2) AS score
      FROM review r JOIN (${songs}) s ON s.id = r.recording_id
      WHERE r.score IS NOT NULL AND r.deleted_at IS NULL
      GROUP BY r.user_id
      HAVING count(*) = (SELECT count(*) FROM (${songs}) every)`);
  }

  async #average(scores: SQL): Promise<ResourceReviews['average']> {
    const { rows } = await this.#db.execute<{ score: string | null; count: number }>(
      sql`SELECT round(avg(p.score), 2) AS score, count(*)::int AS count FROM (${scores}) p`,
    );
    const score = numberOrNull(rows[0]!.score);
    return score === null ? null : { score, count: rows[0]!.count };
  }

  /** What counts as a review is what goes in the feed. */
  async count(viewerId: string, authorId: string): Promise<number> {
    const [row] = await this.#db
      .select({ n: sql<number>`count(*)::int` })
      .from(review)
      .innerJoin(appUser, eq(appUser.id, review.userId))
      .where(
        and(eq(review.userId, authorId), isNotNull(review.publishedAt), visibleReview(viewerId)),
      );
    return row!.n;
  }

  /** The best ones first, so with less than ten records there are fewer of the worst. */
  async bestAndWorst(viewerId: string, authorId: string) {
    const complete = and(
      eq(review.userId, authorId),
      isNotNull(review.releaseGroupId),
      isNotNull(review.publishedAt),
      visibleReview(viewerId),
    );
    const best = await this.#select(viewerId)
      .where(complete)
      .orderBy(desc(review.score), desc(review.publishedAt), desc(review.id))
      .limit(TOP);
    const worst =
      best.length < TOP
        ? []
        : await this.#select(viewerId)
            .where(
              and(
                complete,
                notInArray(
                  review.id,
                  best.map(({ row }) => row.id),
                ),
              ),
            )
            .orderBy(asc(review.score), desc(review.publishedAt), desc(review.id))
            .limit(TOP);
    const ranked = (rows: typeof best) =>
      Promise.all(
        rows.map(async ({ row }): Promise<RankedRelease> => {
          const { title, artists, year, cover } = (await this.#resource(row)).resource;
          return { reviewId: row.id, title, artists, year, cover, score: row.score! };
        }),
      );
    const [first, last] = await Promise.all([ranked(best), ranked(worst)]);
    return { best: first, worst: last };
  }

  /** Only the own ones: hidden or not, the person can go on with it. */
  async current(userId: string): Promise<CurrentRelease> {
    // Rating a song changes all its records at once: the one it was rated from goes first.
    const lastSong = sql`(
      SELECT max(s.updated_at) FROM review s
      WHERE s.user_id = review.user_id AND s.deleted_at IS NULL
        AND s.via_release_group_id = review.release_group_id
    )`;
    const [row] = await this.#db
      .select({ id: sql<string>`${publicId('release', sql`review.release_group_id`)}` })
      .from(review)
      .where(
        and(
          eq(review.userId, userId),
          isNotNull(review.releaseGroupId),
          isNotNull(review.score),
          isNull(review.deletedAt),
        ),
      )
      .orderBy(
        // A record is published once all its songs have a score.
        sql`review.published_at IS NOT NULL`,
        desc(review.updatedAt),
        sql`${lastSong} DESC NULLS LAST`,
        desc(review.id),
      )
      .limit(1);
    return { releaseId: row?.id ?? null };
  }

  /** How each review is called, for whoever already knows its id. */
  async titles(ids: string[]): Promise<Map<string, string | null>> {
    if (ids.length === 0) return new Map();
    const rows = await this.#db.select().from(review).where(inArray(review.id, ids));
    return new Map(
      await Promise.all(
        rows.map(async (row) => [row.id, (await this.#resource(row)).resource.title] as const),
      ),
    );
  }

  async like(viewerId: string, id: string) {
    const author = await this.#authorOf(viewerId, id);
    if (author === viewerId) {
      throw new AppError(400, 'own_review', 'No podés darle “me gusta” a tu propia reseña.');
    }
    await this.#db
      .insert(reviewLike)
      .values({ reviewId: id, userId: viewerId })
      .onConflictDoNothing();
    return this.#likes(viewerId, id);
  }

  async unlike(viewerId: string, id: string) {
    await this.#authorOf(viewerId, id);
    await this.#db
      .delete(reviewLike)
      .where(and(eq(reviewLike.reviewId, id), eq(reviewLike.userId, viewerId)));
    return this.#likes(viewerId, id);
  }

  async #likes(viewerId: string, id: string) {
    const [row] = await this.#db
      .select({ likes: likesOf(viewerId), liked: likedBy(viewerId) })
      .from(review)
      .where(eq(review.id, id));
    if (!row) throw unavailable();
    return row;
  }

  async comment(viewerId: string, id: string, body: string): Promise<Comment> {
    await this.#authorOf(viewerId, id);
    const [created] = await this.#db
      .insert(reviewComment)
      .values({ reviewId: id, userId: viewerId, body })
      .returning({ id: reviewComment.id });
    return this.#comment(viewerId, created!.id);
  }

  /** Works without access to the review: what a person wrote is always theirs. */
  async editComment(viewerId: string, id: string, body: string): Promise<Comment> {
    await this.#db
      .update(reviewComment)
      .set({ body, editedAt: new Date() })
      .where(
        and(
          eq(reviewComment.id, id),
          eq(reviewComment.userId, viewerId),
          ne(reviewComment.body, body),
        ),
      );
    return this.#comment(viewerId, id);
  }

  async deleteComment(viewerId: string, id: string): Promise<void> {
    await this.#db
      .delete(reviewComment)
      .where(and(eq(reviewComment.id, id), eq(reviewComment.userId, viewerId)));
  }

  async #comment(viewerId: string, id: string): Promise<Comment> {
    const [found] = await this.#selectComments().where(
      and(eq(reviewComment.id, id), eq(reviewComment.userId, viewerId)),
    );
    if (!found) throw notFound('Este comentario ya no está.');
    return toComment(viewerId, found);
  }

  async #comments(viewerId: string, reviewId: string): Promise<Comment[]> {
    const rows = await this.#selectComments()
      .where(and(eq(reviewComment.reviewId, reviewId), visibleComment(viewerId)))
      .orderBy(asc(reviewComment.createdAt), asc(reviewComment.id));
    return rows.map((row) => toComment(viewerId, row));
  }

  #selectComments() {
    return this.#db
      .select({ row: reviewComment, ...cardColumns })
      .from(reviewComment)
      .innerJoin(appUser, eq(appUser.id, reviewComment.userId));
  }

  /** Throws when the viewer cannot see the review. */
  async #authorOf(viewerId: string, id: string): Promise<string> {
    const [found] = await this.#db
      .select({ userId: review.userId })
      .from(review)
      .innerJoin(appUser, eq(appUser.id, review.userId))
      .where(and(eq(review.id, id), visibleReview(viewerId)));
    if (!found) throw unavailable();
    return found.userId;
  }

  #select(viewerId: string) {
    return this.#db
      .select({
        row: review,
        ...cardColumns,
        likes: likesOf(viewerId),
        liked: likedBy(viewerId),
        comments: sql<number>`(
          SELECT count(*)::int FROM review_comment
          WHERE review_comment.review_id = review.id AND ${visibleComment(viewerId)}
        )`,
        place: PLACE,
      })
      .from(review)
      .innerJoin(appUser, eq(appUser.id, review.userId));
  }

  #items(viewerId: string, rows: Found[]): Promise<Review[]> {
    return Promise.all(
      rows.map(async (found) =>
        this.#item(viewerId, found, (await this.#resource(found.row)).resource),
      ),
    );
  }

  async #item(viewerId: string, found: Found, resource: Review['resource']): Promise<Review> {
    const { row } = found;
    return {
      id: row.id,
      kind: row.recordingId ? 'recording' : row.releaseGroupId ? 'release' : 'artist',
      score: row.score,
      body: row.body,
      version: row.version,
      date: (row.publishedAt ?? row.createdAt).toISOString(),
      hidden: row.hiddenReason !== null,
      likes: found.likes,
      liked: found.liked,
      commentCount: found.comments,
      tracks: row.releaseGroupId ? await this.#progress(row.releaseGroupId, row.tracksRated) : null,
      songs: null,
      author: toCard(found),
      isMine: row.userId === viewerId,
      resource,
    };
  }

  async #progress(releaseId: string, rated: number | null) {
    const { rows } = await this.#db.execute<{ total: number }>(sql`
      SELECT count(DISTINCT recording_id)::int AS total FROM track
      WHERE release_group_id = ${releaseId}`);
    return { rated: rated ?? 0, total: rows[0]!.total };
  }

  /** What the author has in the songs of a record, with the titles its page shows. */
  async #songs(
    viewerId: string,
    authorId: string,
    releaseId: string,
    tracks: Track[],
  ): Promise<ReviewSong[]> {
    const [{ songs }, hidden] = await Promise.all([
      this.#own.release(authorId, releaseId),
      viewerId === authorId
        ? []
        : this.#db
            .select({ id: review.id })
            .from(review)
            .where(and(eq(review.userId, authorId), isNotNull(review.hiddenReason))),
    ]);
    const hiddenIds = new Set(hidden.map(({ id }) => id));
    return songs.map(({ disc, position, ...song }) => {
      const visible = !song.id || !hiddenIds.has(song.id);
      return {
        disc,
        position,
        id: visible && song.body !== null ? song.id : null,
        title: tracks.find((t) => t.disc === disc && t.position === position)?.title ?? null,
        score: visible ? song.score : null,
        body: visible ? song.body : null,
      };
    });
  }

  /** With the songs of its record, when they are known. */
  async #resource(row: Row): Promise<{ resource: Review['resource']; tracks: Track[] }> {
    if (row.artistId) {
      const id = await this.#publicId('artist', row.artistId);
      const data = await available(this.#catalog.artist(id));
      const resource = {
        id,
        title: data?.name ?? null,
        artists: [],
        release: null,
        year: null,
        genres: data?.genres ?? [],
        cover: data?.image ?? null,
        fromSpotify: data?.spotify === 'ok',
      };
      return { resource, tracks: [] };
    }
    const song = row.recordingId
      ? await this.#song(row.recordingId, row.viaReleaseGroupId)
      : undefined;
    const releaseId = song ? song.releaseId : row.releaseGroupId;
    const publicRelease = releaseId && (await this.#publicId('release', releaseId));
    const data = publicRelease ? await available(this.#catalog.release(publicRelease)) : null;
    const track =
      song && data?.tracks.find((t) => t.disc === song.disc && t.position === song.position);
    const resource = {
      id: song ? await this.#publicId('recording', row.recordingId!) : publicRelease!,
      title: song ? (song.title ?? track?.title ?? null) : (data?.title ?? null),
      artists: song?.artists.length
        ? song.artists
        : (data?.artists.map((artist) => artist.name).filter(Boolean) ?? []),
      release: publicRelease
        ? { id: publicRelease, title: data?.title ?? null, kind: data?.kind ?? null }
        : null,
      year: data?.year ?? null,
      genres: data?.genres ?? [],
      cover: data?.cover ?? null,
      fromSpotify: data?.spotify === 'ok',
    };
    return { resource, tracks: data?.tracks ?? [] };
  }

  /** In the record it was rated from or, if it has none, in any that has it. */
  async #song(recordingId: string, via: string | null) {
    const { rows } = await this.#db.execute<{
      title: string | null;
      artists: string[];
      releaseId: string | null;
      disc: number | null;
      position: number | null;
    }>(sql`
      SELECT nullif(c.title, '') AS title, t.release_group_id AS "releaseId", t.disc, t.position,
        ARRAY(
          SELECT a.name FROM artist_credit k JOIN artist a ON a.id = k.artist_id
          WHERE k.recording_id = c.id AND a.name IS NOT NULL ORDER BY k.position
        ) AS artists
      FROM recording c LEFT JOIN track t ON t.recording_id = c.id
      WHERE c.id = ${recordingId}
      ORDER BY (t.release_group_id = ${via}::uuid) DESC NULLS LAST, t.release_group_id, t.disc,
        t.position
      LIMIT 1`);
    return rows[0]!;
  }

  async #publicId(kind: Review['kind'], id: string): Promise<string> {
    const { rows } = await this.#db.execute<{ id: string }>(
      sql`SELECT ${publicId(kind, sql`${id}::uuid`)} AS id`,
    );
    return rows[0]!.id;
  }
}

const likedBy = (viewerId: string) => sql<boolean>`EXISTS (
  SELECT 1 FROM review_like l WHERE l.review_id = review.id AND l.user_id = ${viewerId}::uuid
)`;

const toComment = (
  viewerId: string,
  { row, ...author }: { row: typeof reviewComment.$inferSelect } & Parameters<typeof toCard>[0],
): Comment => ({
  id: row.id,
  author: toCard(author),
  isMine: row.userId === viewerId,
  body: row.body,
  createdAt: row.createdAt.toISOString(),
  edited: row.editedAt !== null,
  hidden: row.hiddenReason !== null,
});

/** A review is still worth reading without the data of Spotify. */
async function available<T>(response: Promise<CatalogResult<T> | null>): Promise<T | null> {
  try {
    return (await response)?.data ?? null;
  } catch (error) {
    if (error instanceof ProviderDown) return null;
    throw error;
  }
}
