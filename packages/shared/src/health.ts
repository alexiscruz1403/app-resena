import { z } from 'zod';

const serviceStatusSchema = z.enum(['ok', 'down']);

/** `degraded`: without Redis the app still works, only slower. `down`: there is no database. */
export const healthSchema = z.object({
  status: z.enum(['ok', 'degraded', 'down']),
  /** Commit the image was built from. */
  version: z.string(),
  /** Each environment opens the catalog on purpose. */
  catalog: z.boolean(),
  services: z.object({
    database: serviceStatusSchema,
    cache: serviceStatusSchema,
    /** Runs the jobs. Without it everything can be read, so it does not change the status. */
    worker: serviceStatusSchema,
  }),
});

export type Health = z.infer<typeof healthSchema>;
export type ServiceStatus = z.infer<typeof serviceStatusSchema>;
