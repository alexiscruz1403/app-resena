import type { SearchQuery, Track, ArtistSummary, ReleaseKind } from '@vynlist/shared';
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
import type { ArtistRelease, SearchResult } from './providers/provider.js';

const PER_PAGE = 10;

const refOf = (kind: 'release_group' | 'artist') =>
  and(eq(externalRef.provider, 'spotify'), eq(externalRef.kind, kind));

/** `%` and `_` are letters here, not wildcards. */
const contains = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/** What PostgreSQL knows of the catalog: it comes from MusicBrainz, and it is ours to keep. */
export class OwnCatalog {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  /** Kind and year of the records that are already registered, by Spotify id. */
  async data(ids: string[]): Promise<Map<string, { kind: ReleaseKind; year: number | null }>> {
    if (ids.length === 0) return new Map();
    const rows = await this.#db
      .select({ id: externalRef.externalId, kind: releaseGroup.kind, year: releaseGroup.year })
      .from(externalRef)
      .innerJoin(releaseGroup, eq(releaseGroup.id, externalRef.releaseGroupId))
      .where(and(refOf('release_group'), inArray(externalRef.externalId, ids)));
    return new Map(rows.map(({ id, ...data }) => [id, data]));
  }

  async releaseGenres(id: string): Promise<string[]> {
    const rows = await this.#db
      .select({ name: genre.name })
      .from(externalRef)
      .innerJoin(resourceGenre, eq(resourceGenre.releaseGroupId, externalRef.releaseGroupId))
      .innerJoin(genre, eq(genre.id, resourceGenre.genreId))
      .where(and(refOf('release_group'), eq(externalRef.externalId, id)))
      .orderBy(asc(resourceGenre.position));
    return rows.map((row) => row.name);
  }

  async artistGenres(id: string): Promise<string[]> {
    const rows = await this.#db
      .select({ name: genre.name })
      .from(externalRef)
      .innerJoin(resourceGenre, eq(resourceGenre.artistId, externalRef.artistId))
      .innerJoin(genre, eq(genre.id, resourceGenre.genreId))
      .where(and(refOf('artist'), eq(externalRef.externalId, id)))
      .orderBy(asc(resourceGenre.position));
    return rows.map((row) => row.name);
  }

  async release(id: string) {
    const [summary] = await this.#summaries(eq(externalRef.externalId, id), 1, 0);
    if (!summary) return null;
    const tracks: Track[] = await this.#db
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
      .where(and(refOf('release_group'), eq(externalRef.externalId, id)))
      .orderBy(asc(track.disc), asc(track.position));
    return { ...summary, tracks };
  }

  async artist(id: string): Promise<ArtistSummary | null> {
    const [row] = await this.#db
      .select({ name: artist.name })
      .from(externalRef)
      .innerJoin(artist, eq(artist.id, externalRef.artistId))
      .where(and(refOf('artist'), eq(externalRef.externalId, id), isNotNull(artist.name)));
    return row?.name ? { id, name: row.name, image: null } : null;
  }

  async releasesOf(artistId: string): Promise<ArtistRelease[]> {
    const byArtist = this.#db
      .select({ id: artistCredit.releaseGroupId })
      .from(artistCredit)
      .where(
        inArray(
          artistCredit.artistId,
          this.#db
            .select({ id: externalRef.artistId })
            .from(externalRef)
            .where(and(refOf('artist'), eq(externalRef.externalId, artistId))),
        ),
      );
    return this.#summaries(inArray(releaseGroup.id, byArtist), 1000, 0);
  }

  async search({ q, kind, artist: artistFilter, offset }: SearchQuery): Promise<SearchResult> {
    const conditions: (SQL | undefined)[] = [
      or(ilike(releaseGroup.title, contains(q)), this.#creditedTo(q)),
    ];
    if (artistFilter) conditions.push(this.#creditedTo(artistFilter));
    if (kind === 'singles') conditions.push(eq(releaseGroup.kind, 'single'));
    if (kind === 'albums') conditions.push(ne(releaseGroup.kind, 'single'));

    const [releases, artists] = await Promise.all([
      kind === 'artists' ? [] : this.#summaries(and(...conditions), PER_PAGE + 1, offset),
      kind === 'artists' || (kind === 'all' && offset === 0 && !artistFilter)
        ? this.#db
            .select({ id: externalRef.externalId, name: sql<string>`${artist.name}` })
            .from(artist)
            .innerJoin(externalRef, and(refOf('artist'), eq(externalRef.artistId, artist.id)))
            .where(ilike(artist.name, contains(q)))
            .orderBy(asc(artist.name), asc(externalRef.externalId))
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
        id: externalRef.externalId,
        title: sql<string>`${releaseGroup.title}`,
        kind: releaseGroup.kind,
        year: releaseGroup.year,
        trackCount: releaseGroup.trackCount,
      })
      .from(releaseGroup)
      .innerJoin(
        externalRef,
        and(refOf('release_group'), eq(externalRef.releaseGroupId, releaseGroup.id)),
      )
      .where(and(isNotNull(releaseGroup.title), condition))
      .orderBy(asc(releaseGroup.title), asc(externalRef.externalId))
      .limit(limit)
      .offset(offset);
    if (rows.length === 0) return [];

    const credits = await this.#db
      .select({
        internalId: artistCredit.releaseGroupId,
        // An artist can have more than one Spotify id: any of them opens the page.
        id: sql<string | null>`(
          SELECT min(${externalRef.externalId}) FROM ${externalRef}
          WHERE ${externalRef.artistId} = ${artist.id} AND ${externalRef.provider} = 'spotify'
        )`,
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
