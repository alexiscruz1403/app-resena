import { z } from 'zod';

/** Why something is recommended. The web writes the sentence. */
export const reasonSchema = z.discriminatedUnion('type', [
  /** The artist is similar to one the person likes. */
  z.object({ type: z.literal('similar'), artist: z.string() }),
  /** Another record of an artist the person likes. */
  z.object({ type: z.literal('more_from'), artist: z.string() }),
  z.object({ type: z.literal('genre'), genre: z.string() }),
]);
export type Reason = z.infer<typeof reasonSchema>;

export const recommendationSchema = z.object({
  kind: z.enum(['release', 'artist']),
  id: z.string(),
  /** Of MusicBrainz, as everything else but the cover. */
  title: z.string(),
  artists: z.array(z.string()),
  year: z.number().int().nullable(),
  reason: reasonSchema,
  cover: z.url().nullable(),
});
export type Recommendation = z.infer<typeof recommendationSchema>;

/** A record everyone else liked. It is not a recommendation (REC-6). */
export const groupReleaseSchema = z.object({
  id: z.string(),
  /** Null when Spotify is down and MusicBrainz does not know it. */
  title: z.string().nullable(),
  artists: z.array(z.string()),
  year: z.number().int().nullable(),
  cover: z.url().nullable(),
  /** Of the people who rated all of its songs. */
  score: z.number(),
  count: z.number().int(),
});
export type GroupRelease = z.infer<typeof groupReleaseSchema>;

const waiting = {
  /** Songs and artists with a score. */
  rated: z.number().int(),
  group: z.array(groupReleaseSchema),
};
export const recommendationsSchema = z.discriminatedUnion('status', [
  /** There are not enough scores yet. */
  z.object({ status: z.literal('locked'), ...waiting }),
  /** The worker did not finish the first list. */
  z.object({ status: z.literal('preparing'), ...waiting }),
  z.object({ status: z.literal('ready'), items: z.array(recommendationSchema) }),
]);
export type Recommendations = z.infer<typeof recommendationsSchema>;
