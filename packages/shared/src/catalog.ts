import { z } from 'zod';

/** Spotify calls some EPs "single". MusicBrainz corrects the kind when it knows the record. */
export const releaseKindSchema = z.enum(['album', 'ep', 'single', 'other']);
export type ReleaseKind = z.infer<typeof releaseKindSchema>;

/** Spotify ids are always 22 characters in base 62. */
export const externalIdSchema = z.string().regex(/^[A-Za-z0-9]{22}$/);
/** A resource an administrator added by hand has no Spotify id, so its own one opens it. */
export const resourceIdSchema = z.union([externalIdSchema, z.uuid()]);

/** `down`: the answer only has our own data, so covers, audio or results may be missing. */
const spotifyStatusSchema = z.enum(['ok', 'down']);
/** `none`: added by hand, so there is nothing to wait for from Spotify. */
const resourceStatusSchema = z.enum(['ok', 'down', 'none']);

const artistRefSchema = z.object({ id: z.string().nullable(), name: z.string() });

export const releaseSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  artists: z.array(artistRefSchema),
  kind: releaseKindSchema,
  year: z.number().int().nullable(),
  trackCount: z.number().int().nullable(),
  cover: z.url().nullable(),
});
export type ReleaseSummary = z.infer<typeof releaseSummarySchema>;

export const artistSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  image: z.url().nullable(),
});
export type ArtistSummary = z.infer<typeof artistSummarySchema>;

const catalogKindSchema = z.enum(['all', 'albums', 'singles', 'artists']);
/** People are not in the catalog: they have their own route. */
export const searchKindSchema = z.enum([...catalogKindSchema.options, 'people']);
export type SearchKind = z.infer<typeof searchKindSchema>;

export const searchQuerySchema = z.object({
  q: z.string().trim().min(1).max(100),
  kind: catalogKindSchema.default('all'),
  artist: z.string().trim().max(100).optional(),
  offset: z.coerce.number().int().min(0).max(990).default(0),
});
export type SearchQuery = z.infer<typeof searchQuerySchema>;

export const searchResponseSchema = z.object({
  spotify: spotifyStatusSchema,
  artists: z.array(artistSummarySchema),
  releases: z.array(releaseSummarySchema),
  /** Value of `offset` for the next page. */
  nextOffset: z.number().int().nullable(),
});
export type SearchResponse = z.infer<typeof searchResponseSchema>;

/** `embedUrl` is loaded only when the person asks for it (LEG-6). */
export const playerSchema = z.object({ embedUrl: z.url().nullable(), url: z.url() });
export type Player = z.infer<typeof playerSchema>;

export const trackSchema = z.object({
  disc: z.number().int(),
  position: z.number().int(),
  /** Null when Spotify is down and MusicBrainz does not know the song. */
  title: z.string().nullable(),
  durationMs: z.number().int().nullable(),
});
export type Track = z.infer<typeof trackSchema>;

export const releaseSchema = releaseSummarySchema.extend({
  spotify: resourceStatusSchema,
  genres: z.array(z.string()),
  tracks: z.array(trackSchema),
  player: playerSchema.nullable(),
  /** Whether a device can keep it: only what MusicBrainz knows, or was added by hand. */
  savable: z.boolean(),
});
export type Release = z.infer<typeof releaseSchema>;

export const artistSchema = artistSummarySchema.extend({
  spotify: resourceStatusSchema,
  genres: z.array(z.string()),
  player: playerSchema.nullable(),
});
export type Artist = z.infer<typeof artistSchema>;

export const discographySchema = z.object({
  spotify: spotifyStatusSchema,
  /** Some records are missing, because Spotify stopped answering halfway. */
  partial: z.boolean(),
  /** Counts of the whole discography, not of the page or the filter. */
  counts: z.object({
    all: z.number().int(),
    album: z.number().int(),
    ep: z.number().int(),
    single: z.number().int(),
    other: z.number().int(),
  }),
  page: z.number().int(),
  pages: z.number().int(),
  /** Records that match the filter. */
  total: z.number().int(),
  releases: z.array(releaseSummarySchema),
});
export type Discography = z.infer<typeof discographySchema>;
