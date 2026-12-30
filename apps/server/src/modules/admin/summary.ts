import type { AdminSummary } from '@vynlist/shared';
import { count, eq, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { appUser, contentReport } from '../../db/schema.js';
import type { Cache } from '../../lib/cache.js';
import { publicId } from '../reviews/service.js';

const CACHE_SECONDS = 300;
const TOP = 5;
const ZONE = sql.raw(`'America/Argentina/Buenos_Aires'`);
/** From this many days on, one point per week. */
const WEEKLY_FROM = 60;

type Calculated = Omit<AdminSummary, 'openReports'>;
type Totals = Record<`${'reviews' | 'comments' | 'people'}${'Now' | 'Before'}`, number>;

/**
 * The activity of a period, against the one before (ADM-1 to ADM-3). The titles and the genres come
 * from MusicBrainz or from a manual entry: Spotify does not allow analysing its content.
 */
export class Summary {
  readonly #db: Db;
  readonly #cache: Cache;

  constructor(db: Db, cache: Cache) {
    this.#db = db;
    this.#cache = cache;
  }

  async read(days: number): Promise<AdminSummary> {
    const [{ value }, [open]] = await Promise.all([
      this.#cache.getOrCompute(
        `admin:summary:1:${days}`,
        () => CACHE_SECONDS,
        () => this.#calculate(days),
      ),
      this.#db.select({ n: count() }).from(contentReport).where(eq(contentReport.status, 'open')),
    ]);
    return { ...value, openReports: open!.n };
  }

  async #calculate(days: number): Promise<Calculated> {
    /** The dates of Argentina: at night, there it is still the day before. */
    const today = sql`(now() AT TIME ZONE ${ZONE})::date`;
    const midnight = (date: ReturnType<typeof sql>) =>
      sql`(${date})::timestamp AT TIME ZONE ${ZONE}`;
    const start = midnight(sql`${today} - ${days - 1}::int`);
    const startBefore = midnight(sql`${today} - ${2 * days - 1}::int`);
    // Rating a song is also being active, though only what is published counts as a review.
    const active = sql`
      SELECT user_id, created_at AS at FROM review WHERE deleted_at IS NULL
      UNION ALL
      SELECT user_id, published_at FROM review WHERE deleted_at IS NULL AND published_at IS NOT NULL`;
    const published = sql`r.deleted_at IS NULL AND r.published_at >= ${start}`;
    const step = days >= WEEKLY_FROM ? 7 : 1;

    const [totals, activity, scores, genres, top, [accounts]] = await Promise.all([
      this.#db.execute<Totals>(sql`
        SELECT
          (SELECT count(*)::int FROM review r WHERE ${published}) AS "reviewsNow",
          (SELECT count(*)::int FROM review r WHERE r.deleted_at IS NULL
            AND r.published_at >= ${startBefore} AND r.published_at < ${start}) AS "reviewsBefore",
          (SELECT count(*)::int FROM review_comment WHERE created_at >= ${start}) AS "commentsNow",
          (SELECT count(*)::int FROM review_comment
            WHERE created_at >= ${startBefore} AND created_at < ${start}) AS "commentsBefore",
          (SELECT count(DISTINCT user_id)::int FROM (${active}) a
            WHERE at >= ${start}) AS "peopleNow",
          (SELECT count(DISTINCT user_id)::int FROM (${active}) a
            WHERE at >= ${startBefore} AND at < ${start}) AS "peopleBefore"`),
      // Counted back from today, so the last point is always complete up to now.
      this.#db.execute<AdminSummary['activity'][number]>(sql`
        SELECT to_char(p.first, 'YYYY-MM-DD') AS "from", to_char(p.last, 'YYYY-MM-DD') AS "to",
          (SELECT count(*)::int FROM review r WHERE r.deleted_at IS NULL
            AND r.published_at >= ${midnight(sql`p.first`)}
            AND r.published_at < ${midnight(sql`p.last + 1`)}) AS reviews,
          (SELECT count(DISTINCT user_id)::int FROM (${active}) a
            WHERE at >= ${midnight(sql`p.first`)}
            AND at < ${midnight(sql`p.last + 1`)}) AS people
        FROM (
          SELECT greatest(${today} - n - ${step - 1}::int, ${today} - ${days - 1}::int) AS first,
            ${today} - n AS last
          FROM generate_series(0, ${days - 1}::int, ${step}::int) AS n
        ) p
        ORDER BY p.first`),
      this.#db.execute<{ score: number; n: number }>(sql`
        SELECT floor(round(r.score, 1))::int AS score, count(*)::int AS n
        FROM review r WHERE ${published} AND r.score IS NOT NULL GROUP BY 1`),
      this.#db.execute<AdminSummary['genres'][number]>(sql`
        SELECT g.name, count(*)::int AS reviews
        FROM review r
        LEFT JOIN LATERAL (
          SELECT x.genre_id FROM resource_genre x
          WHERE x.artist_id = r.artist_id
            OR x.release_group_id = coalesce(r.release_group_id, (
              SELECT t.release_group_id FROM track t JOIN release_group o ON o.id = t.release_group_id
              WHERE t.recording_id = r.recording_id ORDER BY o.year NULLS LAST, o.id LIMIT 1
            ))
          ORDER BY x.position LIMIT 1
        ) main ON true
        LEFT JOIN genre g ON g.id = main.genre_id
        WHERE ${published}
        GROUP BY g.name ORDER BY reviews DESC, g.name NULLS LAST`),
      this.#db.execute<AdminSummary['top'][number]>(sql`
        SELECT ${publicId('release', sql`o.id`)} AS "publicId", o.title,
          coalesce((
            SELECT string_agg(a.name, ', ' ORDER BY c.position)
            FROM artist_credit c JOIN artist a ON a.id = c.artist_id
            WHERE c.release_group_id = o.id
          ), '') AS artist,
          count(*)::int AS reviews, round(avg(r.score), 2)::float8 AS average
        FROM review r JOIN release_group o ON o.id = r.release_group_id
        WHERE ${published}
        GROUP BY o.id ORDER BY reviews DESC, average DESC, o.title, o.id LIMIT ${TOP}`),
      this.#db.select({ n: count() }).from(appUser).where(eq(appUser.emailVerified, true)),
    ]);

    const t = totals.rows[0]!;
    return {
      days,
      reviews: { now: t.reviewsNow, before: t.reviewsBefore },
      comments: { now: t.commentsNow, before: t.commentsBefore },
      people: { now: t.peopleNow, before: t.peopleBefore },
      accounts: accounts!.n,
      activity: activity.rows,
      scores: Array.from(
        { length: 10 },
        (_, n) => scores.rows.find(({ score }) => score === n + 1)?.n ?? 0,
      ),
      genres: genres.rows,
      top: top.rows,
    };
  }
}
