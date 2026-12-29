import { z } from 'zod';

/** What anyone in the app sees of a person, also with a private profile. */
export const personCardSchema = z.object({
  username: z.string(),
  name: z.string(),
  photo: z.string().nullable(),
});
export type PersonCard = z.infer<typeof personCardSchema>;

/** From who looks to the other person. `pending`: a request nobody answered yet. */
export const followStateSchema = z.enum(['none', 'pending', 'following']);
export type FollowState = z.infer<typeof followStateSchema>;

export const personSchema = personCardSchema.extend({
  isPublic: z.boolean(),
  isMe: z.boolean(),
  follow: followStateSchema,
});
export type Person = z.infer<typeof personSchema>;
export const peopleSchema = z.object({ people: z.array(personSchema) });
export type People = z.infer<typeof peopleSchema>;

export const peopleQuerySchema = z.object({
  /** Without it, people to start following. */
  q: z.string().trim().max(100).default(''),
});

export const followersSchema = peopleSchema.extend({
  owner: personCardSchema,
  isMe: z.boolean(),
  counts: z.object({ followers: z.number().int(), following: z.number().int() }),
});
export type Followers = z.infer<typeof followersSchema>;

export const followResponseSchema = z.object({ follow: followStateSchema });
export type FollowResponse = z.infer<typeof followResponseSchema>;

export const cardsSchema = z.object({ people: z.array(personCardSchema) });
export type Cards = z.infer<typeof cardsSchema>;

/** What the navigation marks with a dot. */
export const noticesSchema = z.object({
  requests: z.number().int(),
  /** Hidden content its author has not seen yet. */
  hidden: z.number().int(),
  /** Reports to review. Always 0 for whoever is not an administrator. */
  reports: z.number().int(),
});
export type Notices = z.infer<typeof noticesSchema>;
