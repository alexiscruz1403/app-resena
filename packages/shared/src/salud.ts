import { z } from 'zod';

const servicioSchema = z.enum(['ok', 'caido']);

/** `degradado`: without Redis the app still works, only slower. `caido`: there is no database. */
export const saludSchema = z.object({
  estado: z.enum(['ok', 'degradado', 'caido']),
  /** Commit the image was built from. */
  version: z.string(),
  /** The catalog stays closed in production until there are accounts. */
  catalogo: z.boolean(),
  servicios: z.object({ base: servicioSchema, cache: servicioSchema }),
});

export type Salud = z.infer<typeof saludSchema>;
export type EstadoServicio = z.infer<typeof servicioSchema>;
