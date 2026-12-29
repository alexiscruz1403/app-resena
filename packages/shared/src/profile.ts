import { z } from 'zod';
import { followStateSchema, personCardSchema } from './social.js';

const rankedReleaseSchema = z.object({
  reviewId: z.uuid(),
  title: z.string().nullable(),
  artists: z.array(z.string()),
  year: z.number().int().nullable(),
  cover: z.url().nullable(),
  score: z.number(),
});
export type RankedRelease = z.infer<typeof rankedReleaseSchema>;

const relation = {
  follow: followStateSchema,
  followsMe: z.boolean(),
};

export const profileSchema = z.discriminatedUnion('access', [
  /** A private profile only has the card: nothing else leaves the server (PER-5). */
  personCardSchema.extend({ access: z.literal('limited'), ...relation }).strict(),
  /** Whoever blocked someone can only undo it. */
  personCardSchema.extend({ access: z.literal('blocked') }).strict(),
  personCardSchema
    .extend({
      access: z.literal('full'),
      ...relation,
      bio: z.string().nullable(),
      isPublic: z.boolean(),
      isMe: z.boolean(),
      /** Hidden by the administration. Only its owner gets here. */
      hidden: z.boolean(),
      counts: z.object({
        reviews: z.number().int(),
        followers: z.number().int(),
        following: z.number().int(),
      }),
      /** Only complete records, and none of them in both lists. */
      best: z.array(rankedReleaseSchema),
      worst: z.array(rankedReleaseSchema),
    })
    .strict(),
]);
export type Profile = z.infer<typeof profileSchema>;
export type FullProfile = Extract<Profile, { access: 'full' }>;
