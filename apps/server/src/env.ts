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
  /** Opened on purpose in each environment. It also asks for a session. */
  CATALOG_ENABLED: z.stringbool().default(false),
  SPOTIFY_CLIENT_ID: optionalKey,
  SPOTIFY_CLIENT_SECRET: optionalKey,
  /** Address of the site: for the links in the emails, and as the contact MusicBrainz asks for. */
  PUBLIC_URL: z.url().default('https://vynlist.alexis-cruz.website'),
  /** Signs the session cookies. */
  BETTER_AUTH_SECRET: z.string().min(32),
  /** Without it nobody can confirm an email or recover a password. */
  RESEND_API_KEY: optionalKey,
  MAIL_FROM: z.string().min(1).default('Vynlist <no-reply@alexis-cruz.website>'),
  /** Besides the administrator. Spotify allows the owner and five people (docs/LEGAL.md, 2.1). */
  MAX_GUESTS: z.coerce.number().int().min(0).default(5),
  /** Of each address, in the whole API. A page asks for several things at once. */
  MAX_REQUESTS_PER_MINUTE: z.coerce.number().int().min(1).default(600),
  /** Profile photos. */
  FILES_DIR: z.string().min(1).default('./files'),
  /** Page of the web app, to add to it what a shared profile shows. The Docker image has it. */
  INDEX_HTML: optionalKey,
  // Only the tests and the development change these.
  RESEND_URL: z.url().default('https://api.resend.com'),
  SPOTIFY_API_URL: z.url().default('https://api.spotify.com/v1'),
  SPOTIFY_ACCOUNTS_URL: z.url().default('https://accounts.spotify.com'),
  COVERART_URL: z.url().default('https://coverartarchive.org'),
  MUSICBRAINZ_URL: z.url().default('https://musicbrainz.org/ws/2'),
  LISTENBRAINZ_URL: z.url().default('https://api.listenbrainz.org/1'),
  LISTENBRAINZ_LABS_URL: z.url().default('https://labs.api.listenbrainz.org'),
});

export type Env = z.infer<typeof envSchema>;

/** MusicBrainz, ListenBrainz and Cover Art Archive ask for the name of the app and a contact. */
export const userAgent = (env: Env) => `Vynlist/${env.APP_VERSION} (${env.PUBLIC_URL})`;

/** Fails at startup with the names of the wrong variables, never with their values. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(source);
  if (result.success) return result.data;
  const names = [...new Set(result.error.issues.map((issue) => issue.path.join('.')))];
  throw new Error(`Missing or invalid environment variables: ${names.join(', ')}`);
}
