import { z } from 'zod';

const cardSchema = z.object({
  username: z.string(),
  name: z.string(),
  photo: z.string().nullable(),
});

/** A private profile only has the card: nothing else leaves the server (PER-5). */
export const profileSchema = z.discriminatedUnion('access', [
  cardSchema.extend({ access: z.literal('limited') }).strict(),
  cardSchema
    .extend({
      access: z.literal('full'),
      bio: z.string().nullable(),
      isPublic: z.boolean(),
      isMe: z.boolean(),
    })
    .strict(),
]);
export type Profile = z.infer<typeof profileSchema>;
