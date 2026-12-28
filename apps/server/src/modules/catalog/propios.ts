import type { Consulta, Pista, ResumenArtista, TipoDisco } from '@vynlist/shared';
import {
  and,
  asc,
  eq,
  exists,
  ilike,
  inArray,
  isNotNull,
  ne,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import {
  artist,
  artistCredit,
  externalRef,
  genre,
  recording,
  releaseGroup,
  resourceGenre,
  track,
} from '../../db/schema.js';
import type { DiscoDeArtista, ResultadoBusqueda } from './providers/provider.js';

const POR_PAGINA = 10;

const refDe = (kind: 'release_group' | 'artist') =>
  and(eq(externalRef.provider, 'spotify'), eq(externalRef.kind, kind));

/** `%` and `_` are letters here, not wildcards. */
const contiene = (texto: string) => `%${texto.replace(/[\\%_]/g, '\\$&')}%`;

/** What PostgreSQL knows of the catalog: it comes from MusicBrainz, and it is ours to keep. */
export class CatalogoPropio {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /** Kind and year of the records that are already registered, by Spotify id. */
  async datos(ids: string[]): Promise<Map<string, { tipo: TipoDisco; anio: number | null }>> {
    if (ids.length === 0) return new Map();
    const filas = await this.#db
      .select({ id: externalRef.externalId, tipo: releaseGroup.kind, anio: releaseGroup.year })
      .from(externalRef)
      .innerJoin(releaseGroup, eq(releaseGroup.id, externalRef.releaseGroupId))
      .where(and(refDe('release_group'), inArray(externalRef.externalId, ids)));
    return new Map(filas.map(({ id, ...datos }) => [id, datos]));
  }

  async generosDeDisco(id: string): Promise<string[]> {
    const filas = await this.#db
      .select({ nombre: genre.name })
      .from(externalRef)
      .innerJoin(resourceGenre, eq(resourceGenre.releaseGroupId, externalRef.releaseGroupId))
      .innerJoin(genre, eq(genre.id, resourceGenre.genreId))
      .where(and(refDe('release_group'), eq(externalRef.externalId, id)))
      .orderBy(asc(resourceGenre.position));
    return filas.map((fila) => fila.nombre);
  }

  async generosDeArtista(id: string): Promise<string[]> {
    const filas = await this.#db
      .select({ nombre: genre.name })
      .from(externalRef)
      .innerJoin(resourceGenre, eq(resourceGenre.artistId, externalRef.artistId))
      .innerJoin(genre, eq(genre.id, resourceGenre.genreId))
      .where(and(refDe('artist'), eq(externalRef.externalId, id)))
      .orderBy(asc(resourceGenre.position));
    return filas.map((fila) => fila.nombre);
  }

  async disco(id: string) {
    const [resumen] = await this.#resumenes(eq(externalRef.externalId, id), 1, 0);
    if (!resumen) return null;
    const pistas: Pista[] = await this.#db
      .select({
        disc: track.disc,
        position: track.position,
        // Empty when nothing but Spotify knows the song.
        title: sql<string | null>`nullif(${recording.title}, '')`,
        durationMs: recording.durationMs,
      })
      .from(externalRef)
      .innerJoin(track, eq(track.releaseGroupId, externalRef.releaseGroupId))
      .innerJoin(recording, eq(recording.id, track.recordingId))
      .where(and(refDe('release_group'), eq(externalRef.externalId, id)))
      .orderBy(asc(track.disc), asc(track.position));
    return { ...resumen, tracks: pistas };
  }

  async artista(id: string): Promise<ResumenArtista | null> {
    const [fila] = await this.#db
      .select({ nombre: artist.name })
      .from(externalRef)
      .innerJoin(artist, eq(artist.id, externalRef.artistId))
      .where(and(refDe('artist'), eq(externalRef.externalId, id), isNotNull(artist.name)));
    return fila?.nombre ? { id, name: fila.nombre, image: null } : null;
  }

  async discosDe(idArtista: string): Promise<DiscoDeArtista[]> {
    const deArtista = this.#db
      .select({ id: artistCredit.releaseGroupId })
      .from(artistCredit)
      .where(
        inArray(
          artistCredit.artistId,
          this.#db
            .select({ id: externalRef.artistId })
            .from(externalRef)
            .where(and(refDe('artist'), eq(externalRef.externalId, idArtista))),
        ),
      );
    return this.#resumenes(inArray(releaseGroup.id, deArtista), 1000, 0);
  }

  async buscar({
    q,
    kind: tipo,
    artist: artista,
    offset: desde,
  }: Consulta): Promise<ResultadoBusqueda> {
    const condiciones: (SQL | undefined)[] = [
      or(ilike(releaseGroup.title, contiene(q)), this.#creditoA(q)),
    ];
    if (artista) condiciones.push(this.#creditoA(artista));
    if (tipo === 'singles') condiciones.push(eq(releaseGroup.kind, 'single'));
    if (tipo === 'albums') condiciones.push(ne(releaseGroup.kind, 'single'));

    const [discos, artistas] = await Promise.all([
      tipo === 'artists' ? [] : this.#resumenes(and(...condiciones), POR_PAGINA + 1, desde),
      tipo === 'artists' || (tipo === 'all' && desde === 0 && !artista)
        ? this.#db
            .select({ id: externalRef.externalId, name: sql<string>`${artist.name}` })
            .from(artist)
            .innerJoin(externalRef, and(refDe('artist'), eq(externalRef.artistId, artist.id)))
            .where(ilike(artist.name, contiene(q)))
            .orderBy(asc(artist.name), asc(externalRef.externalId))
            .limit(POR_PAGINA + 1)
            .offset(tipo === 'artists' ? desde : 0)
        : [],
    ]);
    const paginados = tipo === 'artists' ? artistas : discos;
    return {
      artists: artistas.slice(0, POR_PAGINA).map((fila) => ({ ...fila, image: null })),
      releases: discos.slice(0, POR_PAGINA).map(({ fecha: _fecha, ...disco }) => disco),
      nextOffset: paginados.length > POR_PAGINA ? desde + POR_PAGINA : null,
    };
  }

  #creditoA(nombre: string): SQL {
    return exists(
      this.#db
        .select({ uno: sql`1` })
        .from(artistCredit)
        .innerJoin(artist, eq(artist.id, artistCredit.artistId))
        .where(
          and(
            eq(artistCredit.releaseGroupId, releaseGroup.id),
            ilike(artist.name, contiene(nombre)),
          ),
        ),
    );
  }

  async #resumenes(
    condicion: SQL | undefined,
    limite: number,
    desde: number,
  ): Promise<DiscoDeArtista[]> {
    const filas = await this.#db
      .select({
        interno: releaseGroup.id,
        id: externalRef.externalId,
        title: sql<string>`${releaseGroup.title}`,
        kind: releaseGroup.kind,
        year: releaseGroup.year,
        trackCount: releaseGroup.trackCount,
      })
      .from(releaseGroup)
      .innerJoin(
        externalRef,
        and(refDe('release_group'), eq(externalRef.releaseGroupId, releaseGroup.id)),
      )
      .where(and(isNotNull(releaseGroup.title), condicion))
      .orderBy(asc(releaseGroup.title), asc(externalRef.externalId))
      .limit(limite)
      .offset(desde);
    if (filas.length === 0) return [];

    const creditos = await this.#db
      .select({
        interno: artistCredit.releaseGroupId,
        // An artist can have more than one Spotify id: any of them opens the page.
        id: sql<string | null>`(
          SELECT min(${externalRef.externalId}) FROM ${externalRef}
          WHERE ${externalRef.artistId} = ${artist.id} AND ${externalRef.provider} = 'spotify'
        )`,
        nombre: sql<string>`coalesce(${artist.name}, '')`,
      })
      .from(artistCredit)
      .innerJoin(artist, eq(artist.id, artistCredit.artistId))
      .where(
        inArray(
          artistCredit.releaseGroupId,
          filas.map((fila) => fila.interno),
        ),
      )
      .orderBy(asc(artistCredit.position));
    return filas.map(({ interno, ...disco }) => ({
      ...disco,
      artists: creditos
        .filter((credito) => credito.interno === interno)
        .map(({ id, nombre }) => ({ id, name: nombre })),
      cover: null,
      fecha: '',
    }));
  }
}
