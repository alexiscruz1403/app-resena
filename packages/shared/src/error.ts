import { z } from 'zod';

/** Every error response of the API has this shape. `error` is a stable code; `mensaje` is for people. */
export const errorSchema = z.object({
  error: z.string(),
  mensaje: z.string(),
  detalles: z.array(z.object({ campo: z.string(), mensaje: z.string() })).optional(),
});

export type RespuestaError = z.infer<typeof errorSchema>;
