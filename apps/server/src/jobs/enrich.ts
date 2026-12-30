import type { ReleaseKind } from '@vynlist/shared';
import { and, eq, isNotNull, sql } from 'drizzle-orm';
import type { BaseLogger } from 'pino';
import type { Db } from '../db/client.js';
import {
  artist,
  artistCredit,
  externalRef,
  genre,
  recording,
  releaseGroup,
  resourceGenre,
  track,
} from '../db/schema.js';
import type { Cache } from '../lib/cache.js';
import { recalculate } from '../modules/reviews/recalculate.js';
import type { KnownRelease } from '../modules/catalog/discography.js';
import {
  lockCatalog,
  mergeArtists,
  mergeRecordings,
  type Tx,
} from '../modules/catalog/recordings.js';
import { musicBrainzKeys, MUSICBRAINZ_TTL } from '../modules/catalog/service.js';
import type { MusicBrainz } from './musicbrainz.js';
import type { EnrichJob } from './queue.js';

type ReleaseJob = Extract<EnrichJob, { kind: 'release' }>;

const MAX_GENRES = 3;
const TRACKS_BY_ISRC = 3;
const PER_PAGE = 100;
const DISCOGRAPHY_PAGES = 10;

interface MbCredit {
  artist: { id: string; name: string };
}
interface MbGenre {
  name: string;
  count: number;
}
interface MbRecording {
  id: string;
  title: string;
  length: number | null;
  isrcs?: string[];
}
interface MbTrack {
  title: string;
  recording: MbRecording;
  'artist-credit'?: MbCredit[];
}
interface MbEdition {
  id: string;
  barcode?: string | null;
  'track-count'?: number;
  media?: { 'track-count': number; tracks?: MbTrack[] }[];
  'release-group'?: { id: string };
}
interface MbReleaseGroup {
  id: string;
  title: string;
  'primary-type'?: string | null;
  'first-release-date'?: string;
  'artist-credit'?: MbCredit[];
  genres?: MbGenre[];
}

const KINDS: Record<string, ReleaseKind> = { Album: 'album', EP: 'ep', Single: 'single' };
const kindOf = (mbReleaseGroup: MbReleaseGroup): ReleaseKind =>
  KINDS[mbReleaseGroup['primary-type'] ?? ''] ?? 'other';

function yearOf(mbReleaseGroup: MbReleaseGroup): number | null {
  const year = Number(mbReleaseGroup['first-release-date']?.slice(0, 4));
  return year > 0 ? year : null;
}

const withoutZeros = (code: string) => code.replace(/^0+/, '');
const countOf = (edition: MbEdition) =>
  edition['track-count'] ??
  (edition.media ?? []).reduce((total, medium) => total + medium['track-count'], 0);

/** Fills in what MusicBrainz knows of a resource someone opened. Safe to run again. */
export class Enricher {
  readonly #db: Db;
  readonly #mb: Pick<MusicBrainz, 'get'>;
  readonly #cache: Cache;
  readonly #log: Pick<BaseLogger, 'info'>;

  constructor(parts: {
    db: Db;
    mb: Pick<MusicBrainz, 'get'>;
    cache: Cache;
    log: Pick<BaseLogger, 'info'>;
  }) {
    this.#db = parts.db;
    this.#mb = parts.mb;
    this.#cache = parts.cache;
    this.#log = parts.log;
  }

  async enrich(job: EnrichJob): Promise<void> {
    const found = job.kind === 'release' ? await this.#release(job) : await this.#artist(job.id);
    if (!found) {
      const key = musicBrainzKeys.noMatch(job.kind, job.id);
      await this.#cache.save(key, true, MUSICBRAINZ_TTL);
    }
    this.#log.info({ kind: job.kind, id: job.id, found }, 'resource checked');
  }

  async #release(job: ReleaseJob): Promise<boolean> {
    if (job.tracks.length === 0) return false;
    if (await this.#isKnown(job.id)) return true;
    const editionId = await this.#findEdition(job);
    if (!editionId) return false;
    const edition = await this.#mb.get<MbEdition>(`/release/${editionId}`, {
      inc: 'recordings artist-credits isrcs release-groups',
    });
    const groupId = edition?.['release-group']?.id;
    const group =
      groupId &&
      (await this.#mb.get<MbReleaseGroup>(`/release-group/${groupId}`, {
        inc: 'artist-credits genres',
      }));
    if (!edition || !group) return false;
    await this.#db.transaction((tx) => this.#saveRelease(tx, job, edition, group));
    return true;
  }

  /** By the link to Spotify, then by the barcode, and last by the songs. */
  async #findEdition({ id, upc, tracks }: ReleaseJob): Promise<string | undefined> {
    const link = await this.#mb.get<{ relations?: { release?: { id: string } }[] }>('/url', {
      resource: `https://open.spotify.com/album/${id}`,
      inc: 'release-rels',
    });
    const linked = link?.relations?.find((relation) => relation.release)?.release?.id;
    if (linked) return linked;

    if (upc && /^\d+$/.test(upc)) {
      const code = withoutZeros(upc);
      const response = await this.#mb.get<{ releases?: MbEdition[] }>('/release', {
        query: `barcode:(${code} OR 0${code} OR 00${code})`,
        limit: 10,
      });
      const matches = (response?.releases ?? []).filter(
        (edition) => withoutZeros(edition.barcode ?? '') === code,
      );
      const best = matches.find((edition) => countOf(edition) === tracks.length) ?? matches[0];
      if (best) return best.id;
    }

    // The same songs and the same amount: a compilation that has one of them does not count.
    const isrc = [...new Set(tracks.flatMap((jobTrack) => jobTrack.isrc ?? []))].slice(
      0,
      TRACKS_BY_ISRC,
    );
    let candidates: string[] | undefined;
    for (const code of isrc) {
      const response = await this.#mb.get<{ recordings?: { releases?: MbEdition[] }[] }>(
        `/isrc/${code}`,
        { inc: 'releases media' },
      );
      const withThisOne = new Set(
        (response?.recordings ?? [])
          .flatMap((mbRecording) => mbRecording.releases ?? [])
          .filter((edition) => countOf(edition) === tracks.length)
          .map((edition) => edition.id),
      );
      candidates = candidates ? candidates.filter((id) => withThisOne.has(id)) : [...withThisOne];
      if (candidates.length === 0) return undefined;
    }
    return candidates?.[0];
  }

  async #saveRelease(tx: Tx, job: ReleaseJob, edition: MbEdition, group: MbReleaseGroup) {
    await lockCatalog(tx);
    const values = {
      mbid: group.id,
      title: group.title,
      kind: kindOf(group),
      year: yearOf(group),
    };
    // Someone reviewed it before MusicBrainz answered: the row stays, and so do the reviews.
    const [registered] = await tx
      .select({ id: externalRef.releaseGroupId })
      .from(externalRef)
      .where(
        and(
          eq(externalRef.provider, 'spotify'),
          eq(externalRef.kind, 'release_group'),
          eq(externalRef.externalId, job.id),
        ),
      );
    let releaseGroupId: string;
    if (registered?.id) {
      releaseGroupId = registered.id;
      const same = sql`${releaseGroup.mbid} = ${group.id}::uuid`;
      await tx
        .update(releaseGroup)
        .set({
          ...values,
          // The cover belongs to the one it was before.
          hasCover: sql`CASE WHEN ${same} THEN ${releaseGroup.hasCover} END`,
          coverCheckedAt: sql`CASE WHEN ${same} THEN ${releaseGroup.coverCheckedAt} END`,
        })
        .where(eq(releaseGroup.id, releaseGroupId));
      await tx.delete(artistCredit).where(eq(artistCredit.releaseGroupId, releaseGroupId));
    } else {
      const [row] = await tx
        .insert(releaseGroup)
        .values({ ...values, trackCount: job.tracks.length })
        .returning({ id: releaseGroup.id });
      releaseGroupId = row!.id;
      await tx.insert(externalRef).values({
        provider: 'spotify',
        kind: 'release_group',
        externalId: job.id,
        releaseGroupId,
      });
    }

    const credited = group['artist-credit'] ?? [];
    // With several artists the order can change between the two, so none is linked by guessing.
    const [only] = job.artists;
    if (only && job.artists.length === 1 && credited.length === 1) {
      await this.#linkArtist(tx, only, credited[0]!.artist);
    }
    await this.#credits(tx, credited, { releaseGroupId });
    await this.#genres(tx, group.genres, { releaseGroupId });

    const mbTracks = (edition.media ?? []).flatMap((medium) => medium.tracks ?? []);
    const byIsrc = new Map(
      mbTracks.flatMap((jobTrack) =>
        (jobTrack.recording.isrcs ?? []).map((isrc) => [isrc, jobTrack] as const),
      ),
    );
    const sameCount = mbTracks.length === job.tracks.length;
    for (const [n, jobTrack] of job.tracks.entries()) {
      const mb =
        (jobTrack.isrc ? byIsrc.get(jobTrack.isrc) : undefined) ??
        (sameCount ? mbTracks[n] : undefined);
      const recordingId = await this.#recording(tx, jobTrack, mb);
      await tx
        .insert(track)
        .values({ releaseGroupId, disc: jobTrack.disc, position: jobTrack.position, recordingId })
        // Already registered. If its song was another row, merging them moved this one too.
        .onConflictDoNothing();
    }
    if (registered) await recalculate(tx, [releaseGroupId]);
  }

  /** The score belongs to the recording, so the same one must never be in two rows. */
  async #recording(
    tx: Tx,
    jobTrack: ReleaseJob['tracks'][number],
    mb: MbTrack | undefined,
  ): Promise<string> {
    const [byRef] = await tx
      .select({ id: recording.id, mbid: recording.mbid })
      .from(externalRef)
      .innerJoin(recording, eq(recording.id, externalRef.recordingId))
      .where(
        and(
          eq(externalRef.provider, 'spotify'),
          eq(externalRef.kind, 'recording'),
          eq(externalRef.externalId, jobTrack.id),
        ),
      );
    const [byMbid] = mb
      ? await tx.select().from(recording).where(eq(recording.mbid, mb.recording.id))
      : [];
    const [byIsrc] = jobTrack.isrc
      ? await tx.select().from(recording).where(eq(recording.isrc, jobTrack.isrc))
      : [];

    let id = byMbid?.id ?? byIsrc?.id ?? byRef?.id;
    // Two rows are the same recording only if neither says it is another one in MusicBrainz.
    const same = new Set(
      [byIsrc, byRef].flatMap((row) => (row && row.id !== id && row.mbid === null ? row.id : [])),
    );
    for (const other of same) await mergeRecordings(tx, other, id!);

    if (!id) {
      const [next] = await tx
        .insert(recording)
        .values({
          isrc: jobTrack.isrc,
          mbid: mb?.recording.id ?? null,
          // Without an ISRC or a match nothing identifies it, and Spotify's title cannot be kept.
          title: mb?.recording.title ?? (jobTrack.isrc ? null : ''),
          durationMs: mb?.recording.length ?? null,
        })
        .returning({ id: recording.id });
      id = next!.id;
    } else if (mb) {
      await tx
        .update(recording)
        .set({
          mbid: sql`coalesce(${recording.mbid}, ${mb.recording.id}::uuid)`,
          title: mb.recording.title,
          durationMs: mb.recording.length ?? sql`${recording.durationMs}`,
        })
        .where(
          and(
            eq(recording.id, id),
            sql`(${recording.mbid} IS NULL OR ${recording.mbid} = ${mb.recording.id}::uuid)`,
          ),
        );
    }
    if (mb) {
      const [credited] = await tx
        .select({ id: artistCredit.id })
        .from(artistCredit)
        .where(eq(artistCredit.recordingId, id))
        .limit(1);
      if (!credited) await this.#credits(tx, mb['artist-credit'] ?? [], { recordingId: id });
    }
    await tx
      .insert(externalRef)
      .values({ provider: 'spotify', kind: 'recording', externalId: jobTrack.id, recordingId: id })
      .onConflictDoNothing();
    return id;
  }

  async #credits(
    tx: Tx,
    credits: MbCredit[],
    target: { recordingId: string } | { releaseGroupId: string },
  ): Promise<string[]> {
    const ids: string[] = [];
    for (const [position, credit] of credits.entries()) {
      const artistId = await this.#saveArtist(tx, credit.artist);
      await tx.insert(artistCredit).values({ artistId, position, ...target });
      ids.push(artistId);
    }
    return ids;
  }

  /** The artist can already be registered only by its Spotify id, because someone reviewed it. */
  async #linkArtist(tx: Tx, externalId: string, data: { id: string; name: string }) {
    const [linked] = await tx
      .select({ id: artist.id, mbid: artist.mbid })
      .from(externalRef)
      .innerJoin(artist, eq(artist.id, externalRef.artistId))
      .where(
        and(
          eq(externalRef.provider, 'spotify'),
          eq(externalRef.kind, 'artist'),
          eq(externalRef.externalId, externalId),
        ),
      );
    const id = await this.#saveArtist(tx, data);
    if (linked && linked.id !== id && linked.mbid === null) await mergeArtists(tx, linked.id, id);
    await tx
      .insert(externalRef)
      .values({ provider: 'spotify', kind: 'artist', externalId, artistId: id })
      .onConflictDoNothing();
    return id;
  }

  async #saveArtist(tx: Tx, { id: mbid, name }: { id: string; name: string }) {
    const [row] = await tx
      .insert(artist)
      .values({ mbid, name })
      .onConflictDoUpdate({ target: artist.mbid, set: { name } })
      .returning({ id: artist.id });
    return row!.id;
  }

  async #genres(
    tx: Tx,
    genres: MbGenre[] | undefined,
    target: { artistId: string } | { releaseGroupId: string },
  ): Promise<void> {
    const chosen = [...(genres ?? [])]
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, MAX_GENRES);
    for (const [position, { name }] of chosen.entries()) {
      const [row] = await tx
        .insert(genre)
        .values({ name })
        .onConflictDoUpdate({ target: genre.name, set: { name } })
        .returning({ id: genre.id });
      await tx
        .insert(resourceGenre)
        .values({ genreId: row!.id, position, ...target })
        .onConflictDoNothing();
    }
  }

  async #artist(id: string): Promise<boolean> {
    const mbid = (await this.#registeredMbid(id)) ?? (await this.#mbidByLink(id));
    if (!mbid) return false;
    const data = await this.#mb.get<{ id: string; name: string; genres?: MbGenre[] }>(
      `/artist/${mbid}`,
      { inc: 'genres' },
    );
    if (!data) return false;

    const releases: KnownRelease[] = [];
    for (let page = 0; page < DISCOGRAPHY_PAGES; page++) {
      const response = await this.#mb.get<{
        'release-groups': MbReleaseGroup[];
        'release-group-count': number;
      }>('/release-group', { artist: mbid, limit: PER_PAGE, offset: page * PER_PAGE });
      const groups = response?.['release-groups'] ?? [];
      releases.push(
        ...groups.map((group) => ({
          title: group.title,
          kind: kindOf(group),
          year: yearOf(group),
        })),
      );
      if (releases.length >= (response?.['release-group-count'] ?? 0) || !groups.length) break;
    }

    await this.#db.transaction(async (tx) => {
      await lockCatalog(tx);
      const artistId = await this.#linkArtist(tx, id, { id: mbid, name: data.name });
      await this.#genres(tx, data.genres, { artistId });
    });
    await this.#cache.save(musicBrainzKeys.releases(id), releases, MUSICBRAINZ_TTL);
    return true;
  }

  async #registeredMbid(id: string): Promise<string | undefined> {
    const [row] = await this.#db
      .select({ mbid: artist.mbid })
      .from(externalRef)
      .innerJoin(artist, eq(artist.id, externalRef.artistId))
      .where(and(eq(externalRef.provider, 'spotify'), eq(externalRef.externalId, id)));
    return row?.mbid ?? undefined;
  }

  async #mbidByLink(id: string): Promise<string | undefined> {
    const link = await this.#mb.get<{ relations?: { artist?: { id: string } }[] }>('/url', {
      resource: `https://open.spotify.com/artist/${id}`,
      inc: 'artist-rels',
    });
    return link?.relations?.find((relation) => relation.artist)?.artist?.id;
  }

  /** Not only registered: without a title, MusicBrainz still has to fill it in. */
  async #isKnown(id: string): Promise<boolean> {
    const [row] = await this.#db
      .select({ id: externalRef.externalId })
      .from(externalRef)
      .innerJoin(releaseGroup, eq(releaseGroup.id, externalRef.releaseGroupId))
      .where(
        and(
          eq(externalRef.provider, 'spotify'),
          eq(externalRef.kind, 'release_group'),
          eq(externalRef.externalId, id),
          isNotNull(releaseGroup.title),
        ),
      );
    return row !== undefined;
  }
}
