import type { SearchQuery, Track, ArtistSummary, ReleaseKind } from '@vynlist/shared';
import {
  and,
  asc,
  eq,
  exists,
  ilike,
  inArray,
  isNotNull,
  isNull,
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
import type { ArtistRelease, SearchResult } from './providers/provider.js';

const PER_PAGE = 10;

const refOf = (kind: 'release_group' | 'artist') =>
  and(eq(externalRef.provider, 'spotify'), eq(externalRef.kind, kind));

const releaseRef = and(refOf('release_group'), eq(externalRef.releaseGroupId, releaseGroup.id));
const artistRef = and(refOf('artist'), eq(externalRef.artistId, artist.id));
/** With the joins above: nobody but us has it. */
const isManual = isNull(externalRef.externalId);
/** The id in the address of its page. */
const releasePublicId = sql<string>`coalesce(${externalRef.externalId}, ${releaseGroup.id}::text)`;
const artistPublicId = sql<string>`coalesce(${externalRef.externalId}, ${artist.id}::text)`;

/** Only what an administrator added by hand uses its own id. */
export const isOwnId = (id: string) => id.includes('-');

/** `%` and `_` are letters here, not wildcards. */
export const contains = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/** What PostgreSQL knows of the catalog: it comes from MusicBrainz, and it is ours to keep. */
export class OwnCatalog {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /**
   * Kind and year of the records MusicBrainz knows, by Spotify id. One that is only registered
   * because someone reviewed it has no title, and its kind is not the real one.
   */
  async data(ids: string[]): Promise<Map<string, { kind: ReleaseKind; year: number | null }>> {
    if (ids.length === 0) return new Map();
    const rows = await this.#db
      .select({ id: externalRef.externalId, kind: releaseGroup.kind, year: releaseGroup.year })
      .from(externalRef)
      .innerJoin(releaseGroup, eq(releaseGroup.id, externalRef.releaseGroupId))
      .where(
        and(
          refOf('release_group'),
          inArray(externalRef.externalId, ids),
          isNotNull(releaseGroup.title),
        ),
      );
    return new Map(rows.map(({ id, ...data }) => [id, data]));
  }

  #releaseIds(id: string) {
    return this.#db
      .select({ id: releaseGroup.id })
      .from(releaseGroup)
      .leftJoin(externalRef, releaseRef)
      .where(
        isOwnId(id)
          ? and(eq(releaseGroup.id, id), isNull(externalRef.externalId))
          : eq(externalRef.externalId, id),
      );
  }

  #artistIds(id: string) {
    return this.#db
      .select({ id: artist.id })
      .from(artist)
      .leftJoin(externalRef, artistRef)
      .where(
        isOwnId(id)
          ? and(eq(artist.id, id), isNull(externalRef.externalId))
          : eq(externalRef.externalId, id),
      );
  }

  async releaseGenres(id: string): Promise<string[]> {
    const rows = await this.#db
      .select({ name: genre.name })
      .from(resourceGenre)
      .innerJoin(genre, eq(genre.id, resourceGenre.genreId))
      .where(inArray(resourceGenre.releaseGroupId, this.#releaseIds(id)))
      .orderBy(asc(resourceGenre.position));
    return rows.map((row) => row.name);
  }

  async artistGenres(id: string): Promise<string[]> {
    const rows = await this.#db
      .select({ name: genre.name })
      .from(resourceGenre)
      .innerJoin(genre, eq(genre.id, resourceGenre.genreId))
      .where(inArray(resourceGenre.artistId, this.#artistIds(id)))
      .orderBy(asc(resourceGenre.position));
    return rows.map((row) => row.name);
  }

  async release(id: string) {
    const [summary] = await this.#summaries(inArray(releaseGroup.id, this.#releaseIds(id)), 1, 0);
    if (!summary) return null;
    const tracks: Track[] = await this.#db
      .select({
        disc: track.disc,
        position: track.position,
        // Empty when nothing but Spotify knows the song.
        title: sql<string | null>`nullif(${recording.title}, '')`,
        durationMs: recording.durationMs,
      })
      .from(track)
      .innerJoin(recording, eq(recording.id, track.recordingId))
      .where(inArray(track.releaseGroupId, this.#releaseIds(id)))
      .orderBy(asc(track.disc), asc(track.position));
    return { ...summary, tracks };
  }

  /** Every id that opens a record, and the one MusicBrainz gives it. */
  async identity(id: string): Promise<{ ids: string[]; mbid: string | null } | null> {
    const rows = await this.#db
      .select({ id: releasePublicId, mbid: releaseGroup.mbid })
      .from(releaseGroup)
      .leftJoin(externalRef, releaseRef)
      .where(inArray(releaseGroup.id, this.#releaseIds(id)));
    return rows[0] ? { ids: rows.map((row) => row.id), mbid: rows[0].mbid } : null;
  }

  async artist(id: string): Promise<ArtistSummary | null> {
    const [row] = await this.#db
      .select({ name: artist.name })
      .from(artist)
      .where(and(inArray(artist.id, this.#artistIds(id)), isNotNull(artist.name)));
    return row?.name ? { id, name: row.name, image: null } : null;
  }

  /** `onlyManual`: the ones Spotify does not have. */
  async releasesOf(artistId: string, onlyManual = false): Promise<ArtistRelease[]> {
    const byArtist = this.#db
      .select({ id: artistCredit.releaseGroupId })
      .from(artistCredit)
      .where(inArray(artistCredit.artistId, this.#artistIds(artistId)));
    return this.#summaries(
      and(inArray(releaseGroup.id, byArtist), onlyManual ? isManual : undefined),
      1000,
      0,
    );
  }

  async search(
    { q, kind, artist: artistFilter, offset }: SearchQuery,
    onlyManual = false,
  ): Promise<SearchResult> {
    const conditions: (SQL | undefined)[] = [
      or(ilike(releaseGroup.title, contains(q)), this.#creditedTo(q)),
      onlyManual ? isManual : undefined,
    ];
    if (artistFilter) conditions.push(this.#creditedTo(artistFilter));
    if (kind === 'singles') conditions.push(eq(releaseGroup.kind, 'single'));
    if (kind === 'albums') conditions.push(ne(releaseGroup.kind, 'single'));

    const [releases, artists] = await Promise.all([
      kind === 'artists' ? [] : this.#summaries(and(...conditions), PER_PAGE + 1, offset),
      kind === 'artists' || (kind === 'all' && offset === 0 && !artistFilter)
        ? this.#db
            .select({ id: artistPublicId, name: sql<string>`${artist.name}` })
            .from(artist)
            .leftJoin(externalRef, artistRef)
            .where(and(ilike(artist.name, contains(q)), onlyManual ? isManual : undefined))
            .orderBy(asc(artist.name), asc(artistPublicId))
            .limit(PER_PAGE + 1)
            .offset(kind === 'artists' ? offset : 0)
        : [],
    ]);
    const paged = kind === 'artists' ? artists : releases;
    return {
      artists: artists.slice(0, PER_PAGE).map((row) => ({ ...row, image: null })),
      releases: releases.slice(0, PER_PAGE).map(({ date: _date, ...release }) => release),
      nextOffset: paged.length > PER_PAGE ? offset + PER_PAGE : null,
    };
  }

  #creditedTo(name: string): SQL {
    return exists(
      this.#db
        .select({ one: sql`1` })
        .from(artistCredit)
        .innerJoin(artist, eq(artist.id, artistCredit.artistId))
        .where(
          and(eq(artistCredit.releaseGroupId, releaseGroup.id), ilike(artist.name, contains(name))),
        ),
    );
  }

  async #summaries(
    condition: SQL | undefined,
    limit: number,
    offset: number,
  ): Promise<ArtistRelease[]> {
    const rows = await this.#db
      .select({
        internalId: releaseGroup.id,
        id: releasePublicId,
        title: sql<string>`${releaseGroup.title}`,
        kind: releaseGroup.kind,
        year: releaseGroup.year,
        trackCount: releaseGroup.trackCount,
      })
      .from(releaseGroup)
      .leftJoin(externalRef, releaseRef)
      .where(and(isNotNull(releaseGroup.title), condition))
      .orderBy(asc(releaseGroup.title), asc(releasePublicId))
      .limit(limit)
      .offset(offset);
    if (rows.length === 0) return [];

    const credits = await this.#db
      .select({
        internalId: artistCredit.releaseGroupId,
        // An artist can have more than one Spotify id: any of them opens the page.
        id: sql<string>`coalesce((
          SELECT min(${externalRef.externalId}) FROM ${externalRef}
          WHERE ${externalRef.artistId} = ${artist.id} AND ${externalRef.provider} = 'spotify'
        ), ${artist.id}::text)`,
        name: sql<string>`coalesce(${artist.name}, '')`,
      })
      .from(artistCredit)
      .innerJoin(artist, eq(artist.id, artistCredit.artistId))
      .where(
        inArray(
          artistCredit.releaseGroupId,
          rows.map((row) => row.internalId),
        ),
      )
      .orderBy(asc(artistCredit.position));
    return rows.map(({ internalId, ...release }) => ({
      ...release,
      artists: credits
        .filter((credit) => credit.internalId === internalId)
        .map(({ id, name }) => ({ id, name })),
      cover: null,
      date: '',
    }));
  }
}
