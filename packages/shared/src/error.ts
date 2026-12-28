import { z } from 'zod';

/** Every error response of the API has this shape. `error` is a stable code; `message` is for people. */
export const errorSchema = z.object({
  error: z.string(),
  message: z.string(),
  details: z.array(z.object({ field: z.string(), message: z.string() })).optional(),
});

export type RespuestaError = z.infer<typeof errorSchema>;
