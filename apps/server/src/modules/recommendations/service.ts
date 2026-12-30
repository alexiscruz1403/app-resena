import type { GroupRelease, Recommendation, Recommendations as Answer } from '@vinlist/shared';
import { RECOMMENDATIONS_MIN, RECOMMENDATIONS_SHOWN, SCORES_TO_RECOMMEND } from '@vinlist/shared';
import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { recommendation, type StoredRecommendation } from '../../db/schema.js';
import type { Queue } from '../../jobs/queue.js';
import { AppError } from '../../lib/app-error.js';
import { ProviderDown } from '../catalog/providers/provider.js';
import type { ReviewCatalog } from '../catalog/service.js';
import type { Reviews } from '../reviews/service.js';
import { bestOfGroup, type GroupRecord, type Rated, ratedBy } from './queries.js';

const GROUP_SHOWN = 6;
const HOUR_MS = 3_600_000;
const WEEK_MS = 7 * 24 * HOUR_MS;

/** Whether a candidate has a score, also through another edition or a single. */
export async function isRated(
  reviews: Pick<Reviews, 'release'>,
  userId: string,
  { kind, id, mbid }: Pick<StoredRecommendation, 'kind' | 'id' | 'mbid'>,
  { keys }: Rated,
): Promise<boolean> {
  if (keys.has(`${kind}:${id}`) || (mbid && keys.has(`${kind}:${mbid}`))) return true;
  if (kind === 'artist') return false;
  try {
    return (await reviews.release(userId, id)).rated > 0;
  } catch (error) {
    // Spotify no longer has it: there is no page to open.
    if (error instanceof AppError && error.status === 404) return true;
    if (error instanceof ProviderDown) return false;
    throw error;
  }
}

/** Reads what the worker calculated. */
export class Recommendations {
  readonly #db: Db;
  readonly #catalog: ReviewCatalog;
  readonly #reviews: Pick<Reviews, 'release'>;
  readonly #queue: Pick<Queue, 'recommend'>;

  /** For the copy of a device, `catalog` is an `OfflineCatalog`. */
  constructor(parts: {
    db: Db;
    catalog: ReviewCatalog;
    reviews: Pick<Reviews, 'release'>;
    queue: Pick<Queue, 'recommend'>;
  }) {
    this.#db = parts.db;
    this.#catalog = parts.catalog;
    this.#reviews = parts.reviews;
    this.#queue = parts.queue;
  }

  async of(userId: string): Promise<Answer> {
    const rated = await ratedBy(this.#db, userId);
    if (rated.count < SCORES_TO_RECOMMEND) {
      return { status: 'locked', rated: rated.count, group: await this.#group(userId) };
    }
    const [stored] = await this.#db
      .select()
      .from(recommendation)
      .where(eq(recommendation.userId, userId));
    const items = await this.#unrated(userId, stored?.items ?? [], rated);
    const age = stored ? Date.now() - stored.generatedAt.getTime() : Infinity;
    if (age > WEEK_MS || (items.length < RECOMMENDATIONS_MIN && age > HOUR_MS)) {
      await this.#queue.recommend(userId, true);
    }
    if (items.length === 0) {
      return { status: 'preparing', rated: rated.count, group: await this.#group(userId) };
    }
    return { status: 'ready', items: await Promise.all(items.map((item) => this.#show(item))) };
  }

  /** Filtered here and not only in the worker, so a new score is seen at once (SPEC 7). */
  async #unrated(userId: string, stored: StoredRecommendation[], rated: Rated) {
    const items: StoredRecommendation[] = [];
    for (let from = 0; from < stored.length; from += RECOMMENDATIONS_SHOWN) {
      const missing = RECOMMENDATIONS_SHOWN - items.length;
      if (missing === 0) break;
      const some = stored.slice(from, from + RECOMMENDATIONS_SHOWN);
      const seen = await Promise.all(
        some.map((item) => isRated(this.#reviews, userId, item, rated)),
      );
      items.push(...some.filter((_, i) => !seen[i]).slice(0, missing));
    }
    return items;
  }

  async #show({ mbid: _mbid, ...item }: StoredRecommendation): Promise<Recommendation> {
    return { ...item, cover: await this.#catalog.cover(item.kind, item.id) };
  }

  async #group(userId: string): Promise<GroupRelease[]> {
    const records = await bestOfGroup(this.#db, userId, GROUP_SHOWN);
    return Promise.all(records.map((record) => this.#showRecord(record)));
  }

  async #showRecord({ id, title, artists, year, score, count }: GroupRecord) {
    const known = { id, title, artists, year, score, count };
    // Someone rated it before MusicBrainz knew it.
    const found = title === null ? await this.#details(id) : undefined;
    return {
      ...known,
      ...(found && {
        title: found.title,
        artists: found.artists.map((artist) => artist.name),
        year: found.year,
      }),
      cover: await this.#catalog.cover('release', id),
    };
  }

  async #details(id: string) {
    try {
      return (await this.#catalog.release(id))?.data;
    } catch (error) {
      if (error instanceof ProviderDown) return undefined;
      throw error;
    }
  }
}
