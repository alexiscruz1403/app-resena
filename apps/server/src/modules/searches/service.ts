import { RECENT_SEARCHES, type RecentSearch } from '@vinlist/shared';
import { desc, eq } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { searchHistory } from '../../db/schema.js';

/** From the newest one. */
export async function recentSearches(db: Db, userId: string): Promise<RecentSearch[]> {
  const rows = await db
    .select()
    .from(searchHistory)
    .where(eq(searchHistory.userId, userId))
    .orderBy(desc(searchHistory.createdAt), desc(searchHistory.id))
    .limit(RECENT_SEARCHES);
  return rows.map(({ id, query, filters }) => ({
    id,
    q: query,
    kind: filters.kind ?? 'all',
    artist: filters.artist ?? '',
  }));
}
