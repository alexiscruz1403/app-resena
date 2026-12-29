import { z } from 'zod';

const serviceStatusSchema = z.enum(['ok', 'down']);

/** `degraded`: without Redis the app still works, only slower. `down`: there is no database. */
export const healthSchema = z.object({
  status: z.enum(['ok', 'degraded', 'down']),
  /** Commit the image was built from. */
  version: z.string(),
  /** The catalog stays closed in production until there are accounts. */
  catalog: z.boolean(),
  services: z.object({ database: serviceStatusSchema, cache: serviceStatusSchema }),
});

export type Health = z.infer<typeof healthSchema>;
export type ServiceStatus = z.infer<typeof serviceStatusSchema>;
