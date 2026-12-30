import type {
  AdminRecording,
  AdminRelease,
  AdminReleaseDetail,
  AdminReleases,
  editReleaseSchema,
  Missing,
  newReleaseSchema,
  releasesQuerySchema,
} from '@vinlist/shared';
import { and, asc, desc, eq, exists, ilike, ne, or, type SQL, sql } from 'drizzle-orm';
import type { z } from 'zod';
import type { Db } from '../../db/client.js';
import {
  artist,
  artistCredit,
  genre,
  recording,
  releaseGroup,
  resourceGenre,
  track,
} from '../../db/schema.js';
import { notFound } from '../../lib/app-error.js';
import { contains } from '../catalog/own-catalog.js';
import { lockCatalog, mergeRecordings, type Tx } from '../catalog/recordings.js';
import { logAction } from './actions.js';

const PAGE = 30;
const LIMIT = 50;

// In plain SQL: in a query of one table, Drizzle writes its columns without the name of the table.
const artistsOfRelease = sql<string>`coalesce((
  SELECT string_agg(a.name, ', ' ORDER BY c.position)
  FROM artist_credit c JOIN artist a ON a.id = c.artist_id
  WHERE c.release_group_id = release_group.id
), '')`;
const genresOfRelease = sql<string[]>`coalesce((
  SELECT json_agg(g.name ORDER BY r.position)
  FROM resource_genre r JOIN genre g ON g.id = r.genre_id
  WHERE r.release_group_id = release_group.id
), '[]'::json)`;
const publicId = sql<string>`coalesce((
  SELECT min(e.external_id) FROM external_ref e
  WHERE e.release_group_id = release_group.id AND e.provider = 'spotify'
), release_group.id::text)`;
const artistsOfRecording = sql<string>`coalesce((
  SELECT string_agg(a.name, ', ' ORDER BY c.position)
  FROM artist_credit c JOIN artist a ON a.id = c.artist_id
  WHERE c.recording_id = recording.id
), '')`;
const releasesOfRecording = sql<string[]>`coalesce((
  SELECT json_agg(DISTINCT g.title)
  FROM track t JOIN release_group g ON g.id = t.release_group_id
  WHERE t.recording_id = recording.id AND g.title IS NOT NULL
), '[]'::json)`;

const reviewsOfRelease = sql<number>`(
  SELECT count(*)::int FROM review r
  WHERE r.release_group_id = release_group.id AND r.published_at IS NOT NULL AND r.deleted_at IS NULL
)`;
const LACKS: Record<Missing, SQL<boolean>> = {
  genre: sql`(NOT EXISTS (
    SELECT 1 FROM resource_genre r WHERE r.release_group_id = release_group.id
  ))`,
  // With an id of Spotify, the cover is the one it gives: whether there is one is not stored.
  cover: sql`(release_group.has_cover IS FALSE OR (release_group.mbid IS NULL AND NOT EXISTS (
    SELECT 1 FROM external_ref e
    WHERE e.release_group_id = release_group.id AND e.provider = 'spotify'
  )))`,
  musicbrainz: sql`(release_group.mbid IS NULL)`,
};
const missingInRelease = sql<Missing[]>`to_json(array_remove(ARRAY[
  CASE WHEN ${LACKS.genre} THEN 'genre' END,
  CASE WHEN ${LACKS.cover} THEN 'cover' END,
  CASE WHEN ${LACKS.musicbrainz} THEN 'musicbrainz' END
], NULL))`;

/**
 * What an administrator adds and corrects by hand (CAT-10). It only shows what the database has:
 * a title that only Spotify knows stays empty, because writing it here would store it.
 */
export class AdminResources {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  async releases({
    q,
    missing,
    offset,
  }: z.output<typeof releasesQuerySchema>): Promise<AdminReleases> {
    const text = contains(q);
    const byArtist = exists(
      this.#db
        .select({ one: sql`1` })
        .from(artistCredit)
        .innerJoin(artist, eq(artist.id, artistCredit.artistId))
        .where(and(eq(artistCredit.releaseGroupId, releaseGroup.id), ilike(artist.name, text))),
    );
    const [rows, [counts]] = await Promise.all([
      this.#releases(
        and(
          q ? or(ilike(releaseGroup.title, text), byArtist) : undefined,
          missing && LACKS[missing],
        ),
        PAGE + 1,
        offset,
      ),
      this.#db
        .select({
          all: sql<number>`count(*)::int`,
          genre: sql<number>`count(*) FILTER (WHERE ${LACKS.genre})::int`,
          cover: sql<number>`count(*) FILTER (WHERE ${LACKS.cover})::int`,
          musicbrainz: sql<number>`count(*) FILTER (WHERE ${LACKS.musicbrainz})::int`,
        })
        .from(releaseGroup),
    ]);
    return {
      counts: counts!,
      releases: rows.slice(0, PAGE),
      nextOffset: rows.length > PAGE ? offset + PAGE : null,
    };
  }

  async release(id: string): Promise<AdminReleaseDetail> {
    const [release] = await this.#releases(eq(releaseGroup.id, id));
    if (!release) throw notFound('No encontramos este disco.');
    const tracks = await this.#db
      .select({
        recordingId: recording.id,
        disc: track.disc,
        position: track.position,
        title: sql<string | null>`nullif(${recording.title}, '')`,
        releases: sql<number>`(
          SELECT count(DISTINCT t.release_group_id)::integer FROM track t
          WHERE t.recording_id = ${recording.id}
        )`,
      })
      .from(track)
      .innerJoin(recording, eq(recording.id, track.recordingId))
      .where(eq(track.releaseGroupId, id))
      .orderBy(asc(track.disc), asc(track.position));
    return { ...release, tracks };
  }

  async create(
    adminId: string,
    body: z.output<typeof newReleaseSchema>,
  ): Promise<AdminReleaseDetail> {
    const id = await this.#db.transaction(async (tx) => {
      const artistId = await this.#artist(tx, body.artist);
      const [release] = await tx
        .insert(releaseGroup)
        .values({
          title: body.title,
          kind: body.kind,
          year: body.year,
          trackCount: body.tracks.length,
        })
        .returning({ id: releaseGroup.id });
      const releaseGroupId = release!.id;
      const recordings = await tx
        .insert(recording)
        .values(body.tracks.map((title) => ({ title })))
        .returning({ id: recording.id });
      await tx.insert(track).values(
        recordings.map(({ id: recordingId }, n) => ({
          releaseGroupId,
          disc: 1,
          position: n + 1,
          recordingId,
        })),
      );
      await tx
        .insert(artistCredit)
        .values([
          { artistId, position: 0, releaseGroupId },
          ...recordings.map(({ id: recordingId }) => ({ artistId, position: 0, recordingId })),
        ]);
      await this.#genres(tx, releaseGroupId, body.genres);
      await logAction(tx, adminId, 'release_created', { releaseId: releaseGroupId });
      return releaseGroupId;
    });
    return this.release(id);
  }

  async edit(
    adminId: string,
    id: string,
    body: z.output<typeof editReleaseSchema>,
  ): Promise<AdminReleaseDetail> {
    const { genres, ...changes } = body;
    await this.#db.transaction(async (tx) => {
      if (Object.keys(changes).length > 0) {
        await tx.update(releaseGroup).set(changes).where(eq(releaseGroup.id, id));
      }
      const [found] = await tx
        .select({ id: releaseGroup.id })
        .from(releaseGroup)
        .where(eq(releaseGroup.id, id));
      if (found && genres) await this.#genres(tx, id, genres);
      if (found) await logAction(tx, adminId, 'release_edited', { releaseId: id });
    });
    return this.release(id);
  }

  /** `except`: the song that is already chosen. */
  async recordings(q: string, except?: string): Promise<AdminRecording[]> {
    return this.#db
      .select({
        id: recording.id,
        title: sql<string>`${recording.title}`,
        artist: artistsOfRecording,
        releases: releasesOfRecording,
      })
      .from(recording)
      .where(
        and(ilike(recording.title, contains(q)), except ? ne(recording.id, except) : undefined),
      )
      .orderBy(asc(recording.title), asc(recording.id))
      .limit(LIMIT);
  }

  async merge(adminId: string, keep: string, remove: string): Promise<void> {
    await this.#db.transaction(async (tx) => {
      await lockCatalog(tx);
      const found = await tx
        .select({ id: recording.id })
        .from(recording)
        .where(or(eq(recording.id, keep), eq(recording.id, remove)))
        .orderBy(asc(recording.id))
        .for('update');
      if (found.length !== 2) throw notFound('Una de las dos canciones ya no está.');
      await mergeRecordings(tx, remove, keep);
      await logAction(tx, adminId, 'recordings_merged', { recordingId: keep });
    });
  }

  /** The ones that lack more go first: they are the ones to correct. */
  #releases(condition: SQL | undefined, limit = 1, offset = 0): Promise<AdminRelease[]> {
    return this.#db
      .select({
        id: releaseGroup.id,
        publicId,
        title: releaseGroup.title,
        artist: artistsOfRelease,
        kind: releaseGroup.kind,
        year: releaseGroup.year,
        genres: genresOfRelease,
        reviews: reviewsOfRelease,
        missing: missingInRelease,
      })
      .from(releaseGroup)
      .where(condition)
      .orderBy(
        desc(sql`json_array_length(${missingInRelease})`),
        asc(releaseGroup.title),
        asc(releaseGroup.id),
      )
      .limit(limit)
      .offset(offset);
  }

  /** The one with that name. With two, nobody knows which, so it is another one. */
  async #artist(tx: Tx, name: string): Promise<string> {
    const same = await tx
      .select({ id: artist.id })
      .from(artist)
      .where(sql`lower(${artist.name}) = lower(${name})`)
      .limit(2);
    if (same.length === 1) return same[0]!.id;
    const [created] = await tx.insert(artist).values({ name }).returning({ id: artist.id });
    return created!.id;
  }

  async #genres(tx: Tx, releaseGroupId: string, names: string[]): Promise<void> {
    await tx.delete(resourceGenre).where(eq(resourceGenre.releaseGroupId, releaseGroupId));
    for (const [position, name] of [...new Set(names)].entries()) {
      const [row] = await tx
        .insert(genre)
        .values({ name })
        .onConflictDoUpdate({ target: genre.name, set: { name } })
        .returning({ id: genre.id });
      await tx.insert(resourceGenre).values({ genreId: row!.id, releaseGroupId, position });
    }
  }
}
