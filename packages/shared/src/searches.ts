import { z } from 'zod';
import { searchKindSchema } from './catalog.js';

export const newSearchSchema = z.object({
  q: z.string().trim().min(1).max(100),
  kind: searchKindSchema.default('all'),
  artist: z.string().trim().max(100).default(''),
});
export type NewSearch = z.input<typeof newSearchSchema>;

export const recentSearchSchema = newSearchSchema.extend({
  id: z.uuid(),
  kind: searchKindSchema,
  artist: z.string(),
});
export type RecentSearch = z.infer<typeof recentSearchSchema>;
export const recentSearchesSchema = z.object({ searches: z.array(recentSearchSchema) });
export type RecentSearches = z.infer<typeof recentSearchesSchema>;
