import { z } from 'zod';

const servicioSchema = z.enum(['ok', 'down']);

/** `degraded`: without Redis the app still works, only slower. `down`: there is no database. */
export const saludSchema = z.object({
  status: z.enum(['ok', 'degraded', 'down']),
  /** Commit the image was built from. */
  version: z.string(),
  /** The catalog stays closed in production until there are accounts. */
  catalog: z.boolean(),
  services: z.object({ database: servicioSchema, cache: servicioSchema }),
});

export type Salud = z.infer<typeof saludSchema>;
export type EstadoServicio = z.infer<typeof servicioSchema>;
