import { z } from 'zod';

/** The VPS file lists the keys that are still missing with an empty value. */
const optionalKey = z
  .string()
  .trim()
  .transform((value) => value || undefined)
  .optional();

const envSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  APP_VERSION: z.string().min(1).default('dev'),
  /** Closed in production until there are accounts: visitors must not see Spotify content. */
  CATALOG_ENABLED: z.stringbool().default(false),
  SPOTIFY_CLIENT_ID: optionalKey,
  SPOTIFY_CLIENT_SECRET: optionalKey,
  /** MusicBrainz asks for a contact in every request, and the site is ours. */
  PUBLIC_URL: z.url().default('https://vynlist.alexis-cruz.website'),
  // Only the tests change these.
  SPOTIFY_API_URL: z.url().default('https://api.spotify.com/v1'),
  SPOTIFY_ACCOUNTS_URL: z.url().default('https://accounts.spotify.com'),
  MUSICBRAINZ_URL: z.url().default('https://musicbrainz.org/ws/2'),
});

export type Env = z.infer<typeof envSchema>;

/** Fails at startup with the names of the wrong variables, never with their values. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;
  const names = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
  throw new Error(`Missing or invalid environment variables: ${names.join(', ')}`);
}
