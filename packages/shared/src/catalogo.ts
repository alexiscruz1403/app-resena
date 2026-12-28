import { z } from 'zod';

/** Spotify calls some EPs "single". MusicBrainz corrects the kind when it knows the record. */
export const tipoDiscoSchema = z.enum(['album', 'ep', 'single', 'other']);
export type TipoDisco = z.infer<typeof tipoDiscoSchema>;

/** For now a resource is identified by its Spotify id, which is always 22 characters in base 62. */
export const idExternoSchema = z.string().regex(/^[A-Za-z0-9]{22}$/);

/** `down`: the answer only has our own data, so covers, audio or results may be missing. */
const estadoSpotifySchema = z.enum(['ok', 'down']);

const artistaRefSchema = z.object({ id: z.string().nullable(), name: z.string() });

export const resumenDiscoSchema = z.object({
  id: z.string(),
  title: z.string(),
  artists: z.array(artistaRefSchema),
  kind: tipoDiscoSchema,
  year: z.number().int().nullable(),
  trackCount: z.number().int().nullable(),
  cover: z.url().nullable(),
});
export type ResumenDisco = z.infer<typeof resumenDiscoSchema>;

export const resumenArtistaSchema = z.object({
  id: z.string(),
  name: z.string(),
  image: z.url().nullable(),
});
export type ResumenArtista = z.infer<typeof resumenArtistaSchema>;

export const tipoBusquedaSchema = z.enum(['all', 'albums', 'singles', 'artists']);
export type TipoBusqueda = z.infer<typeof tipoBusquedaSchema>;

export const consultaSchema = z.object({
  q: z.string().trim().min(1).max(100),
  kind: tipoBusquedaSchema.default('all'),
  artist: z.string().trim().max(100).optional(),
  offset: z.coerce.number().int().min(0).max(990).default(0),
});
export type Consulta = z.infer<typeof consultaSchema>;

export const busquedaSchema = z.object({
  spotify: estadoSpotifySchema,
  artists: z.array(resumenArtistaSchema),
  releases: z.array(resumenDiscoSchema),
  /** Value of `offset` for the next page. */
  nextOffset: z.number().int().nullable(),
});
export type Busqueda = z.infer<typeof busquedaSchema>;

/** `embedUrl` is loaded only when the person asks for it (LEG-6). */
export const reproductorSchema = z.object({ embedUrl: z.url().nullable(), url: z.url() });
export type Reproductor = z.infer<typeof reproductorSchema>;

export const pistaSchema = z.object({
  disc: z.number().int(),
  position: z.number().int(),
  /** Null when Spotify is down and MusicBrainz does not know the song. */
  title: z.string().nullable(),
  durationMs: z.number().int().nullable(),
});
export type Pista = z.infer<typeof pistaSchema>;

export const discoSchema = resumenDiscoSchema.extend({
  spotify: estadoSpotifySchema,
  genres: z.array(z.string()),
  tracks: z.array(pistaSchema),
  player: reproductorSchema,
});
export type Disco = z.infer<typeof discoSchema>;

export const artistaSchema = resumenArtistaSchema.extend({
  spotify: estadoSpotifySchema,
  genres: z.array(z.string()),
  player: reproductorSchema,
});
export type Artista = z.infer<typeof artistaSchema>;

export const discografiaSchema = z.object({
  spotify: estadoSpotifySchema,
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
  releases: z.array(resumenDiscoSchema),
});
export type Discografia = z.infer<typeof discografiaSchema>;
