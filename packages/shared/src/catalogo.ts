import { z } from 'zod';

/** Spotify calls some EPs "single". MusicBrainz corrects the kind when it knows the record. */
export const tipoDiscoSchema = z.enum(['album', 'ep', 'single', 'other']);
export type TipoDisco = z.infer<typeof tipoDiscoSchema>;

/** For now a resource is identified by its Spotify id, which is always 22 characters in base 62. */
export const idExternoSchema = z.string().regex(/^[A-Za-z0-9]{22}$/);

/** `caido`: the answer only has our own data, so covers, audio or results may be missing. */
const estadoSpotifySchema = z.enum(['ok', 'caido']);

const artistaRefSchema = z.object({ id: z.string().nullable(), nombre: z.string() });

export const resumenDiscoSchema = z.object({
  id: z.string(),
  titulo: z.string(),
  artistas: z.array(artistaRefSchema),
  tipo: tipoDiscoSchema,
  anio: z.number().int().nullable(),
  canciones: z.number().int().nullable(),
  portada: z.url().nullable(),
});
export type ResumenDisco = z.infer<typeof resumenDiscoSchema>;

export const resumenArtistaSchema = z.object({
  id: z.string(),
  nombre: z.string(),
  imagen: z.url().nullable(),
});
export type ResumenArtista = z.infer<typeof resumenArtistaSchema>;

export const tipoBusquedaSchema = z.enum(['todo', 'albumes', 'sencillos', 'artistas']);
export type TipoBusqueda = z.infer<typeof tipoBusquedaSchema>;

export const consultaSchema = z.object({
  q: z.string().trim().min(1).max(100),
  tipo: tipoBusquedaSchema.default('todo'),
  artista: z.string().trim().max(100).optional(),
  desde: z.coerce.number().int().min(0).max(990).default(0),
});
export type Consulta = z.infer<typeof consultaSchema>;

export const busquedaSchema = z.object({
  spotify: estadoSpotifySchema,
  artistas: z.array(resumenArtistaSchema),
  discos: z.array(resumenDiscoSchema),
  /** Value of `desde` for the next page. */
  siguiente: z.number().int().nullable(),
});
export type Busqueda = z.infer<typeof busquedaSchema>;

/** `incrustado` is loaded only when the person asks for it (LEG-6). */
export const reproductorSchema = z.object({ incrustado: z.url().nullable(), enlace: z.url() });
export type Reproductor = z.infer<typeof reproductorSchema>;

export const pistaSchema = z.object({
  disco: z.number().int(),
  numero: z.number().int(),
  /** Null when Spotify is down and MusicBrainz does not know the song. */
  titulo: z.string().nullable(),
  duracionMs: z.number().int().nullable(),
});
export type Pista = z.infer<typeof pistaSchema>;

export const discoSchema = resumenDiscoSchema.extend({
  spotify: estadoSpotifySchema,
  generos: z.array(z.string()),
  pistas: z.array(pistaSchema),
  reproductor: reproductorSchema,
});
export type Disco = z.infer<typeof discoSchema>;

export const artistaSchema = resumenArtistaSchema.extend({
  spotify: estadoSpotifySchema,
  generos: z.array(z.string()),
  reproductor: reproductorSchema,
});
export type Artista = z.infer<typeof artistaSchema>;

export const DISCOS_POR_PAGINA = 10;

export const discografiaSchema = z.object({
  spotify: estadoSpotifySchema,
  /** Some records are missing, because Spotify stopped answering halfway. */
  parcial: z.boolean(),
  /** Counts of the whole discography, not of the page or the filter. */
  cantidades: z.object({
    todos: z.number().int(),
    album: z.number().int(),
    ep: z.number().int(),
    single: z.number().int(),
    other: z.number().int(),
  }),
  pagina: z.number().int(),
  paginas: z.number().int(),
  /** Records that match the filter. */
  total: z.number().int(),
  discos: z.array(resumenDiscoSchema),
});
export type Discografia = z.infer<typeof discografiaSchema>;
