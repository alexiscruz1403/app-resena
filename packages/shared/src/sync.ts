import { z } from 'zod';
import { releaseSchema, resourceIdSchema } from './catalog.js';
import { SYNC_CHANGES, SYNC_SAVED } from './limits.js';
import { profileSchema } from './profile.js';
import { recommendationsSchema } from './recommendations.js';
import {
  currentReleaseSchema,
  deleteReviewSchema,
  ownReleaseSchema,
  ownReviewSchema,
  resourceReviewsSchema,
  reviewKindSchema,
  reviewListSchema,
  reviewPageSchema,
  savedReviewSchema,
  saveReviewSchema,
} from './reviews.js';
import { recentSearchSchema } from './searches.js';

const target = { kind: reviewKindSchema, id: resourceIdSchema };

/** A change of the queue of a device. */
export const syncChangeSchema = z.discriminatedUnion('type', [
  saveReviewSchema.extend({ type: z.literal('save'), ...target }),
  deleteReviewSchema.extend({ type: z.literal('remove'), ...target, scores: z.boolean() }),
]);
export type SyncChange = z.input<typeof syncChangeSchema>;

export const syncSchema = z.object({
  /** Whose changes they are: the browser can have the session of another account by now. */
  account: z.string(),
  /** In the order they were made. */
  changes: z.array(syncChangeSchema).max(SYNC_CHANGES),
  /** Records kept in the device, to bring what changed in them. */
  saved: z.array(resourceIdSchema).max(SYNC_SAVED),
});
export type Sync = z.input<typeof syncSchema>;

const contentSchema = z.object({ score: z.number().nullable(), body: z.string().nullable() });

export const syncConflictSchema = z.object({
  opId: z.uuid(),
  status: z.literal('conflict'),
  current: ownReviewSchema,
  /** When the version of the server was written. Null when there was never one. */
  changedAt: z.iso.datetime().nullable(),
  sent: contentSchema,
  /** Of a song: each record that has it, with the average each version would leave. */
  releases: z.array(
    z.object({
      title: z.string().nullable(),
      current: z.number().nullable(),
      sent: z.number().nullable(),
    }),
  ),
});
export type SyncConflict = z.infer<typeof syncConflictSchema>;

export const syncResultSchema = z.discriminatedUnion('status', [
  savedReviewSchema.extend({ opId: z.uuid(), status: z.literal('applied') }),
  syncConflictSchema,
  /** It would fail again. */
  z.object({
    opId: z.uuid(),
    status: z.literal('rejected'),
    error: z.string(),
    message: z.string(),
  }),
  /** It can work later. */
  z.object({ opId: z.uuid(), status: z.literal('retry') }),
]);
export type SyncResult = z.infer<typeof syncResultSchema>;

/** A record for a device. Nothing in it comes from Spotify but identifiers (docs/LEGAL.md). */
export const bundleSchema = z.object({
  /** Every id that opens it. */
  ids: z.array(z.string()),
  release: releaseSchema,
  own: ownReleaseSchema,
  reviews: resourceReviewsSchema,
  /** The same reviews, as their own pages show them. */
  pages: z.array(reviewPageSchema),
  /** Whether there may be a cover to ask for. */
  cover: z.boolean(),
});
export type Bundle = z.infer<typeof bundleSchema>;

export const syncResponseSchema = z.object({
  results: z.array(syncResultSchema),
  /** Without the ones that no longer exist. */
  saved: z.array(z.object({ id: z.string(), bundle: bundleSchema })),
});
export type SyncResponse = z.infer<typeof syncResponseSchema>;

/** What a device keeps besides the saved records, always replaced as a whole. */
export const offlineSchema = z.object({
  /** Whether this person rated something, which is when the app offers to be installed. */
  rated: z.boolean(),
  feed: reviewListSchema,
  /** The own one and the followed ones. */
  profiles: z.array(z.object({ profile: profileSchema, reviews: reviewListSchema })),
  pages: z.array(reviewPageSchema),
  searches: z.array(recentSearchSchema),
  current: currentReleaseSchema,
  recommendations: recommendationsSchema,
});
export type Offline = z.infer<typeof offlineSchema>;
