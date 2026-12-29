import type {
  DeleteReview,
  OwnArtist,
  OwnRelease,
  OwnReview,
  OwnSong,
  Review,
  ReviewKind,
  ReviewSong,
  SavedReview,
  SaveReviewData,
  Track,
} from '@vynlist/shared';
import { average } from '@vynlist/shared';
import { and, eq, isNull, type SQL, sql } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { appUser, review, syncOp } from '../../db/schema.js';
import { AppError, notFound } from '../../lib/app-error.js';
import { isOwnId } from '../catalog/own-catalog.js';
import { ProviderDown } from '../catalog/providers/provider.js';
import { holdCatalog, type Tx } from '../catalog/recordings.js';
import { registerArtist, registerRelease, type ReleaseIdentifiers } from '../catalog/register.js';
import type { Catalog, CatalogResult } from '../catalog/service.js';
import { photoUrl } from '../profiles/me.js';
import { canSee } from '../profiles/visibility.js';
import { recalculate, uuids } from './recalculate.js';

type Row = typeof review.$inferSelect;
type Content = { score: number | null; body: string | null };
type Change = { opId: string; version: number; release?: string | undefined };

/** The version on the server is not the one the change starts from. */
export class VersionConflict extends Error {
  readonly current: OwnReview;
  readonly sent: Content;

  constructor(current: OwnReview, sent: Content) {
    super('version conflict');
    this.current = current;
    this.sent = sent;
  }
}

const REF_KIND = { recording: 'recording', release: 'release_group', artist: 'artist' } as const;
const TARGET = {
  recording: review.recordingId,
  release: review.releaseGroupId,
  artist: review.artistId,
} as const;
const MISSING = {
  recording: 'No encontramos esta canción.',
  release: 'No encontramos este disco.',
  artist: 'No encontramos este artista.',
} as const;

/** The id in the address of a page. The same resource can have several ids of Spotify. */
const publicId = (kind: ReviewKind, id: SQL) => sql`coalesce((
  SELECT min(x.external_id) FROM external_ref x
  WHERE x.provider = 'spotify' AND x.${sql.identifier(`${REF_KIND[kind]}_id`)} = ${id}
), ${id}::text)`;

const own = (row: Row | undefined): OwnReview => ({
  id: row && !row.deletedAt ? row.id : null,
  version: row?.version ?? 0,
  score: row && !row.deletedAt ? row.score : null,
  body: row && !row.deletedAt ? row.body : null,
});

export class Reviews {
  readonly #db: Db;
  readonly #catalog: Catalog;

  constructor(db: Db, catalog: Catalog) {
    this.#db = db;
    this.#catalog = catalog;
  }

  /** The id of the row of a resource, or undefined when it is not registered. */
  async #find(kind: ReviewKind, id: string, db: Db | Tx = this.#db): Promise<string | undefined> {
    const table = sql.identifier(REF_KIND[kind]);
    const { rows } = await db.execute<{ id: string }>(
      isOwnId(id)
        ? sql`SELECT id FROM ${table} WHERE id = ${id}`
        : sql`SELECT ${sql.identifier(`${REF_KIND[kind]}_id`)} AS id FROM external_ref
              WHERE provider = 'spotify' AND kind = ${REF_KIND[kind]} AND external_id = ${id}`,
    );
    return rows[0]?.id;
  }

  async #identifiers(id: string): Promise<ReleaseIdentifiers> {
    const release = isOwnId(id) ? null : await this.#catalog.identifiers(id);
    if (!release) throw notFound(MISSING.release);
    return release;
  }

  async #row(userId: string, kind: ReviewKind, id: string, db: Db | Tx = this.#db) {
    const [row] = await db
      .select()
      .from(review)
      .where(and(eq(review.userId, userId), eq(TARGET[kind], id)));
    return row;
  }

  /** What a person has in a record and in its songs. Works on one that nobody reviewed yet. */
  async release(userId: string, id: string): Promise<OwnRelease> {
    const releaseId = await this.#find('release', id);
    if (!releaseId) return this.#unregistered(userId, await this.#identifiers(id));
    const [row, { rows }] = await Promise.all([
      this.#row(userId, 'release', releaseId),
      this.#db.execute<Omit<OwnSong, 'score'> & { score: string | null; recordingId: string }>(sql`
        SELECT t.disc, t.position, t.recording_id AS "recordingId",
          ${publicId('recording', sql`t.recording_id`)} AS "trackId",
          CASE WHEN r.deleted_at IS NULL THEN r.id END AS id,
          coalesce(r.version, 0) AS version,
          CASE WHEN r.deleted_at IS NULL THEN r.score END AS score,
          CASE WHEN r.deleted_at IS NULL THEN r.body END AS body,
          ARRAY(
            SELECT DISTINCT g.title FROM track o
            JOIN release_group g ON g.id = o.release_group_id
            WHERE o.recording_id = t.recording_id AND g.id <> ${releaseId} AND g.title IS NOT NULL
            ORDER BY g.title
          ) AS "alsoIn"
        FROM track t
        LEFT JOIN review r ON r.recording_id = t.recording_id AND r.user_id = ${userId}
        WHERE t.release_group_id = ${releaseId}
        ORDER BY t.disc, t.position`),
    ]);
    // The same song can be twice in a record, and it counts once.
    const scores = new Map(rows.map((song) => [song.recordingId, song.score]));
    return {
      ...own(row),
      ...totals([...scores.values()].map(numberOrNull)),
      songs: rows.map(({ recordingId: _recordingId, score, ...song }) => ({
        ...song,
        score: numberOrNull(score),
      })),
    };
  }

  /** Its songs can already have a score, from another record that has them. */
  async #unregistered(userId: string, { tracks }: ReleaseIdentifiers): Promise<OwnRelease> {
    const { rows } = await this.#db.execute<{
      n: number;
      recordingId: string;
      id: string | null;
      version: number | null;
      score: string | null;
      body: string | null;
      alsoIn: string[];
    }>(sql`
      SELECT DISTINCT ON (s.n) s.n::int AS n, c.id AS "recordingId",
        CASE WHEN r.deleted_at IS NULL THEN r.id END AS id, r.version, r.score, r.body,
        ARRAY(
          SELECT DISTINCT g.title FROM track o
          JOIN release_group g ON g.id = o.release_group_id
          WHERE o.recording_id = c.id AND g.title IS NOT NULL ORDER BY g.title
        ) AS "alsoIn"
      FROM jsonb_array_elements(${JSON.stringify(tracks)}::jsonb) WITH ORDINALITY AS s(track, n)
      LEFT JOIN external_ref e ON e.provider = 'spotify' AND e.kind = 'recording'
        AND e.external_id = s.track->>'id'
      JOIN recording c ON c.id = e.recording_id OR c.isrc = s.track->>'isrc'
      LEFT JOIN review r ON r.recording_id = c.id AND r.user_id = ${userId}
      ORDER BY s.n, (c.id = e.recording_id) DESC NULLS LAST`);
    const known = new Map(rows.map((row) => [row.n, row]));
    const songs = tracks.map(({ id: trackId, disc, position }, i): OwnSong => {
      const row = known.get(i + 1);
      return {
        disc,
        position,
        trackId,
        id: row?.id ?? null,
        version: row?.version ?? 0,
        score: numberOrNull(row?.score),
        body: row?.body ?? null,
        alsoIn: row?.alsoIn ?? [],
      };
    });
    const scores = new Map(
      songs.map((song, i) => [known.get(i + 1)?.recordingId ?? i, song.score]),
    );
    return { ...own(undefined), ...totals([...scores.values()]), songs };
  }

  async artist(userId: string, id: string): Promise<OwnArtist> {
    const artistId = await this.#find('artist', id);
    if (!artistId) return { ...own(undefined), songs: { average: null, count: 0 } };
    const [row, { rows }] = await Promise.all([
      this.#row(userId, 'artist', artistId),
      // Without its own credits, a song is by whoever the record is by.
      this.#db.execute<{ average: string | null; count: number }>(sql`
        SELECT round(avg(r.score), 2) AS average, count(*)::int AS count
        FROM review r
        WHERE r.user_id = ${userId} AND r.recording_id IS NOT NULL
          AND r.score IS NOT NULL AND r.deleted_at IS NULL
          AND CASE
            WHEN EXISTS (SELECT 1 FROM artist_credit c WHERE c.recording_id = r.recording_id)
            THEN EXISTS (
              SELECT 1 FROM artist_credit c
              WHERE c.recording_id = r.recording_id AND c.artist_id = ${artistId})
            ELSE EXISTS (
              SELECT 1 FROM track t JOIN artist_credit c ON c.release_group_id = t.release_group_id
              WHERE t.recording_id = r.recording_id AND c.artist_id = ${artistId})
          END`),
    ]);
    const { average, count } = rows[0]!;
    return { ...own(row), songs: { average: numberOrNull(average), count } };
  }

  async save(userId: string, kind: ReviewKind, id: string, data: SaveReviewData) {
    if (kind === 'release' && data.score !== null) {
      throw new AppError(
        400,
        'score_is_average',
        'El puntaje de un disco es el promedio de sus canciones.',
        { field: 'score' },
      );
    }
    if (data.score !== null || data.body !== null) await this.#register(kind, id, data.release);
    return this.#change(userId, kind, id, data, { score: data.score, body: data.body });
  }

  async remove(userId: string, kind: ReviewKind, id: string, data: DeleteReview) {
    return this.#change(userId, kind, id, data, { score: null, body: null }, data.scores);
  }

  async #register(kind: ReviewKind, id: string, releaseId: string | undefined): Promise<void> {
    const release = kind === 'release' ? id : kind === 'recording' ? releaseId : undefined;
    if (release && !(await this.#find('release', release))) {
      await registerRelease(this.#db, await this.#identifiers(release));
    }
    if (kind === 'artist' && !isOwnId(id) && !(await this.#find('artist', id))) {
      if (!(await this.#catalog.artist(id))) throw notFound(MISSING.artist);
      await registerArtist(this.#db, id);
    }
  }

  async #change(
    userId: string,
    kind: ReviewKind,
    id: string,
    change: Change,
    content: Content,
    alsoScores = false,
  ): Promise<SavedReview> {
    const version = await this.#db.transaction(async (tx) => {
      await holdCatalog(tx);
      // One change of a person at a time: each one can touch the average of several records.
      await tx
        .select({ id: appUser.id })
        .from(appUser)
        .where(eq(appUser.id, userId))
        .for('no key update');
      const target = await this.#find(kind, id, tx);
      const row = target ? await this.#row(userId, kind, target, tx) : undefined;
      const [applied] = await tx
        .select({ userId: syncOp.userId })
        .from(syncOp)
        .where(eq(syncOp.opId, change.opId));
      if (applied && applied.userId !== userId) {
        throw new AppError(400, 'invalid_data', 'Revisá los datos enviados.');
      }
      if (applied) return row?.version ?? 0;
      if ((row?.version ?? 0) !== change.version) throw new VersionConflict(own(row), content);

      const empty = content.score === null && content.body === null;
      if (!target && !empty) throw notFound(MISSING[kind]);
      const changed =
        target && (row || !empty || alsoScores)
          ? await this.#apply(tx, userId, kind, target, row, change.release, content, alsoScores)
          : undefined;
      const result = { reviewId: changed?.id ?? null, version: changed?.version ?? 0 };
      await tx.insert(syncOp).values({ opId: change.opId, userId, result });
      return result.version;
    });
    const release = kind === 'release' ? id : kind === 'recording' ? change.release : undefined;
    return {
      version,
      release: release ? await this.release(userId, release) : null,
      artist: kind === 'artist' ? await this.artist(userId, id) : null,
    };
  }

  async #apply(
    tx: Tx,
    userId: string,
    kind: ReviewKind,
    target: string,
    row: Row | undefined,
    fromRelease: string | undefined,
    content: Content,
    alsoScores: boolean,
  ): Promise<Row | undefined> {
    const now = new Date();
    if (kind === 'release') {
      if (row || content.body !== null) {
        await this.#write(tx, userId, kind, target, row, {
          body: content.body,
          // Without songs to average there is nothing left. With them, the score stays.
          deletedAt: content.body === null && row?.score == null ? now : null,
        });
      }
      const releases = alsoScores ? await this.#clearScores(tx, userId, target) : [];
      await recalculate(tx, [...new Set([target, ...releases])], userId);
      return this.#row(userId, kind, target, tx);
    }

    const deletedAt = content.score === null && content.body === null ? now : null;
    const publishedAt = content.score === null ? null : (row?.publishedAt ?? now);
    if (kind === 'artist') {
      await this.#write(tx, userId, kind, target, row, { ...content, deletedAt, publishedAt });
      return this.#row(userId, kind, target, tx);
    }

    const releases = await releasesWith(tx, [target]);
    const from = fromRelease && (await this.#find('release', fromRelease, tx));
    if (fromRelease && (!from || !releases.includes(from))) throw notFound(MISSING.recording);
    const via = from || (row && !row.deletedAt ? row.viaReleaseGroupId : null);
    await this.#write(tx, userId, kind, target, row, {
      ...content,
      deletedAt,
      viaReleaseGroupId: via,
      // The feed shows the record it was rated from, once it is complete.
      publishedAt: via ? null : publishedAt,
    });
    if (from && content.score !== null) {
      const release = await this.#row(userId, 'release', from, tx);
      if (!release || release.deletedAt) {
        await this.#write(tx, userId, 'release', from, release, { body: null, deletedAt: null });
      }
    }
    await recalculate(tx, releases, userId);
    return this.#row(userId, kind, target, tx);
  }

  async #write(
    tx: Tx,
    userId: string,
    kind: ReviewKind,
    target: string,
    row: Row | undefined,
    values: Partial<typeof review.$inferInsert>,
  ): Promise<void> {
    if (!row) {
      const key = { recording: 'recordingId', release: 'releaseGroupId', artist: 'artistId' }[kind];
      await tx.insert(review).values({ userId, [key]: target, ...values });
      return;
    }
    const now = new Date();
    await tx
      .update(review)
      .set({
        ...values,
        version: row.version + 1,
        updatedAt: now,
        // Writing it again after deleting it is another review.
        ...(row.deletedAt && !values.deletedAt && { createdAt: now }),
      })
      .where(eq(review.id, row.id));
  }

  /** Returns every record that has one of the songs. The comments stay. */
  async #clearScores(tx: Tx, userId: string, releaseId: string): Promise<string[]> {
    const { rows } = await tx.execute<{ id: string }>(sql`
      UPDATE review SET score = NULL, published_at = NULL, version = version + 1,
        updated_at = now(), deleted_at = CASE WHEN body IS NULL THEN now() END
      WHERE user_id = ${userId} AND deleted_at IS NULL AND score IS NOT NULL
        AND recording_id IN (SELECT recording_id FROM track WHERE release_group_id = ${releaseId})
      RETURNING recording_id AS id`);
    return releasesWith(
      tx,
      rows.map((row) => row.id),
    );
  }

  /** Null when it does not exist or the viewer cannot see it: it does not say which. */
  async one(viewerId: string, id: string): Promise<Review | null> {
    const [found] = await this.#db
      .select({
        row: review,
        username: appUser.username,
        name: appUser.name,
        image: appUser.image,
      })
      .from(review)
      .innerJoin(appUser, eq(appUser.id, review.userId))
      .where(
        and(
          eq(review.id, id),
          isNull(review.deletedAt),
          eq(appUser.emailVerified, true),
          canSee(viewerId),
        ),
      );
    if (!found) return null;
    const { row } = found;
    const { resource, tracks } = await this.#resource(row);
    const kind = row.recordingId ? 'recording' : row.releaseGroupId ? 'release' : 'artist';
    return {
      id: row.id,
      kind,
      score: row.score,
      body: row.body,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      tracks: row.releaseGroupId ? await this.#progress(row.releaseGroupId, row.tracksRated) : null,
      songs: row.releaseGroupId ? await this.#songs(row.userId, resource.id, tracks) : null,
      author: { username: found.username, name: found.name, photo: photoUrl(found.image) },
      isMine: row.userId === viewerId,
      resource,
    };
  }

  async #progress(releaseId: string, rated: number | null) {
    const { rows } = await this.#db.execute<{ total: number }>(sql`
      SELECT count(DISTINCT recording_id)::int AS total FROM track
      WHERE release_group_id = ${releaseId}`);
    return { rated: rated ?? 0, total: rows[0]!.total };
  }

  /** What the author has in the songs of a record, with the titles its page shows. */
  async #songs(authorId: string, releaseId: string, tracks: Track[]): Promise<ReviewSong[]> {
    const { songs } = await this.release(authorId, releaseId);
    return songs.map(({ disc, position, score, body }) => ({
      disc,
      position,
      title: tracks.find((t) => t.disc === disc && t.position === position)?.title ?? null,
      score,
      body,
    }));
  }

  /** With the songs of its record, when they are known. */
  async #resource(row: Row): Promise<{ resource: Review['resource']; tracks: Track[] }> {
    if (row.artistId) {
      const id = await this.#publicId('artist', row.artistId);
      const data = await available(this.#catalog.artist(id));
      const resource = {
        id,
        title: data?.name ?? null,
        artists: [],
        release: null,
        year: null,
        genres: data?.genres ?? [],
        cover: data?.image ?? null,
        fromSpotify: data?.spotify === 'ok',
      };
      return { resource, tracks: [] };
    }
    const song = row.recordingId
      ? await this.#song(row.recordingId, row.viaReleaseGroupId)
      : undefined;
    const releaseId = song ? song.releaseId : row.releaseGroupId;
    const publicRelease = releaseId && (await this.#publicId('release', releaseId));
    const data = publicRelease ? await available(this.#catalog.release(publicRelease)) : null;
    const track =
      song && data?.tracks.find((t) => t.disc === song.disc && t.position === song.position);
    const resource = {
      id: song ? await this.#publicId('recording', row.recordingId!) : publicRelease!,
      title: song ? (song.title ?? track?.title ?? null) : (data?.title ?? null),
      artists: song?.artists.length
        ? song.artists
        : (data?.artists.map((artist) => artist.name).filter(Boolean) ?? []),
      release: publicRelease
        ? { id: publicRelease, title: data?.title ?? null, kind: data?.kind ?? null }
        : null,
      year: data?.year ?? null,
      genres: data?.genres ?? [],
      cover: data?.cover ?? null,
      fromSpotify: data?.spotify === 'ok',
    };
    return { resource, tracks: data?.tracks ?? [] };
  }

  /** In the record it was rated from or, if it has none, in any that has it. */
  async #song(recordingId: string, via: string | null) {
    const { rows } = await this.#db.execute<{
      title: string | null;
      artists: string[];
      releaseId: string | null;
      disc: number | null;
      position: number | null;
    }>(sql`
      SELECT nullif(c.title, '') AS title, t.release_group_id AS "releaseId", t.disc, t.position,
        ARRAY(
          SELECT a.name FROM artist_credit k JOIN artist a ON a.id = k.artist_id
          WHERE k.recording_id = c.id AND a.name IS NOT NULL ORDER BY k.position
        ) AS artists
      FROM recording c LEFT JOIN track t ON t.recording_id = c.id
      WHERE c.id = ${recordingId}
      ORDER BY (t.release_group_id = ${via}::uuid) DESC NULLS LAST, t.release_group_id, t.disc,
        t.position
      LIMIT 1`);
    return rows[0]!;
  }

  async #publicId(kind: ReviewKind, id: string): Promise<string> {
    const { rows } = await this.#db.execute<{ id: string }>(
      sql`SELECT ${publicId(kind, sql`${id}::uuid`)} AS id`,
    );
    return rows[0]!.id;
  }
}

/** node-postgres gives a numeric as text, so it does not lose precision. */
const numberOrNull = (value: string | number | null | undefined) =>
  value === null || value === undefined ? null : Number(value);

function totals(scores: (number | null)[]) {
  const rated = scores.filter((score) => score !== null);
  return { score: average(rated), rated: rated.length, total: scores.length };
}

async function releasesWith(tx: Tx, recordings: string[]): Promise<string[]> {
  if (recordings.length === 0) return [];
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT DISTINCT release_group_id AS id FROM track
    WHERE recording_id = ANY(${uuids(recordings)})`);
  return rows.map((row) => row.id);
}

/** A review is still worth reading without the data of Spotify. */
async function available<T>(response: Promise<CatalogResult<T> | null>): Promise<T | null> {
  try {
    return (await response)?.data ?? null;
  } catch (error) {
    if (error instanceof ProviderDown) return null;
    throw error;
  }
}
