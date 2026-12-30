import { normalize, RECOMMENDATIONS_MIN } from '@vinlist/shared';
import { eq } from 'drizzle-orm';
import type { BaseLogger } from 'pino';
import type { Db } from '../db/client.js';
import { recommendation, type StoredRecommendation } from '../db/schema.js';
import type { Cache } from '../lib/cache.js';
import type { Catalog } from '../modules/catalog/service.js';
import {
  artistsOf,
  bestOfGroup,
  type KnownArtist,
  type Rated,
  ratedBy,
} from '../modules/recommendations/queries.js';
import {
  type Candidate,
  CANDIDATES,
  choose,
  chooseSources,
  genreTaste,
  SAME_ARTIST,
  takeTurns,
  weigh,
} from '../modules/recommendations/rank.js';
import { isRated } from '../modules/recommendations/service.js';
import type { Reviews } from '../modules/reviews/service.js';
import type { ListenBrainz } from './listenbrainz.js';
import type { MusicBrainz } from './musicbrainz.js';

const DAY = 86_400;
const MAX_SIMILAR = 25;
const RECORDS_PER_SOURCE = 2;
/** Of each artist, how many titles are looked for in Spotify until there are enough. */
const TRIES_PER_SOURCE = 5;
const MAX_GENRES = 5;
const SONGS_IN_EP = 3;
/** With nothing known of the taste of the person, so there is always something to show. */
const ANY_GENRE = ['rock', 'pop', 'electronic'];
/** "Various Artists" and "[unknown]". */
const NOBODY = new Set([
  '89ad4ac3-39f7-470e-963a-56509c546377',
  '125ec42a-7229-4250-afc5-e057484327fe',
]);

interface MbGenre {
  name: string;
  count: number;
}
interface MbArtist {
  id: string;
  name: string;
  genres?: MbGenre[];
  relations?: { ended?: boolean; url?: { resource: string } }[];
}
interface MbRecord {
  id: string;
  title: string;
  'primary-type'?: string | null;
  'secondary-types'?: string[];
  'first-release-date'?: string;
  genres?: MbGenre[];
}

interface Artist {
  mbid: string;
  name: string;
  /** Ids of Spotify. */
  ids: string[];
  genres: string[];
}
interface Album {
  mbid: string;
  title: string;
  kind: 'album' | 'ep';
  year: number | null;
  genres: string[];
}
interface Source extends Artist {
  score: number;
  albums: Album[];
}

const names = (genres: MbGenre[] | undefined) =>
  [...(genres ?? [])]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, MAX_GENRES)
    .map((genre) => genre.name);

const votes = (record: MbRecord) =>
  (record.genres ?? []).reduce((total, genre) => total + genre.count, 0);

interface Parts {
  db: Db;
  mb: Pick<MusicBrainz, 'get'>;
  listenBrainz: Pick<ListenBrainz, 'similar'>;
  catalog: Pick<Catalog, 'search'>;
  reviews: Pick<Reviews, 'release'>;
  cache: Cache;
  log: Pick<BaseLogger, 'info' | 'warn'>;
}

/**
 * Calculates what to recommend to a person, from their own scores, ListenBrainz and MusicBrainz.
 * Spotify only gives the id of the page of each one: its terms do not allow more (docs/LEGAL.md).
 */
export class Recommender {
  readonly #parts: Parts;

  constructor(parts: Parts) {
    this.#parts = parts;
  }

  /** Throws when a source did not answer, so the job is tried again. */
  async recommend(userId: string): Promise<void> {
    const { db, log } = this.#parts;
    const rated = await ratedBy(db, userId);
    if (rated.average === null) {
      await db.delete(recommendation).where(eq(recommendation.userId, userId));
      return;
    }
    const run = new Run(this.#parts, userId, rated);
    const items = await run.calculate();
    const [before] = await db
      .select({ items: recommendation.items })
      .from(recommendation)
      .where(eq(recommendation.userId, userId));
    // A list cut short by a failure does not replace a better one.
    if (run.failed.size === 0 || items.length >= (before?.items.length ?? 0)) {
      const values = { items, generatedAt: new Date() };
      await db
        .insert(recommendation)
        .values({ userId, ...values })
        .onConflictDoUpdate({ target: recommendation.userId, set: values });
    }
    log.info({ count: items.length, failed: [...run.failed] }, 'recommendations calculated');
    if (run.failed.size > 0) {
      throw new Error(`Recommendations without ${[...run.failed].join(', ')}`);
    }
  }
}

type Service = 'musicbrainz' | 'listenbrainz' | 'spotify';

class Run {
  /** After its first failure, a source is not asked again until the next run. */
  readonly failed = new Set<Service>();
  readonly #parts: Parts;
  readonly #userId: string;
  readonly #rated: Rated;

  constructor(parts: Parts, userId: string, rated: Rated) {
    this.#parts = parts;
    this.#userId = userId;
    this.#rated = rated;
  }

  async calculate(): Promise<StoredRecommendation[]> {
    const known = await artistsOf(this.#parts.db, this.#userId);
    const sources = await this.#sources(chooseSources(known, this.#rated.average!));
    const taste = genreTaste(sources);
    const heard = new Set([
      ...known.flatMap((artist) => (artist.mbid ? [artist.mbid] : [])),
      ...sources.map((source) => source.mbid),
    ]);
    const candidates = [
      ...(await this.#similar(sources, heard, taste)),
      ...(await this.#records(sources, taste, RECORDS_PER_SOURCE)),
    ];
    if (choose(candidates).length < CANDIDATES) {
      candidates.push(...(await this.#fill(taste, heard, candidates)));
    }
    if (choose(candidates).length < RECOMMENDATIONS_MIN) {
      candidates.push(...(await this.#records(sources, taste, RECOMMENDATIONS_MIN)));
    }
    return choose(candidates).map(({ weight: _weight, artistKey: _artistKey, ...item }) => item);
  }

  /** The chosen artists, with what MusicBrainz knows of them. */
  async #sources(chosen: KnownArtist[]): Promise<Source[]> {
    const sources: Source[] = [];
    for (const { mbid, name, score, ids, genres } of chosen) {
      const id = mbid ?? (await this.#mbidOf(ids));
      if (!id || NOBODY.has(id) || sources.some((source) => source.mbid === id)) continue;
      // Someone rated only through a song may have no id of Spotify, nor genres.
      const found =
        name && ids.length > 0 && genres.length > 0 ? undefined : await this.#artist(id);
      const albums = await this.#albums(id);
      const ownGenres = genres.length > 0 ? genres : (found?.genres ?? []);
      const artistName = name ?? found?.name;
      if (!artistName) continue;
      sources.push({
        mbid: id,
        name: artistName,
        ids: [...new Set([...ids, ...(found?.ids ?? [])])],
        genres: ownGenres.length > 0 ? ownGenres : genresOf(albums),
        score,
        albums,
      });
    }
    return sources;
  }

  async #similar(sources: Source[], heard: Set<string>, taste: Map<string, number>) {
    const best = new Map<string, { similarity: number; source: Source; order: number }>();
    for (const source of sources) {
      const similar = await this.#ask('listenbrainz', () =>
        this.#parts.listenBrainz.similar(source.mbid),
      );
      for (const { mbid, similarity } of similar ?? []) {
        if (heard.has(mbid) || NOBODY.has(mbid)) continue;
        const order = weigh({ similarity, score: source.score, genres: [] }, taste);
        if ((best.get(mbid)?.order ?? -1) < order) best.set(mbid, { similarity, source, order });
      }
    }
    const candidates: Candidate[] = [];
    const chosen = takeTurns(
      [...best],
      ([, { order }]) => order,
      ([, { source }]) => source.mbid,
    ).slice(0, MAX_SIMILAR);
    for (const [mbid, { similarity, source }] of chosen) {
      const found = await this.#artist(mbid);
      if (!found || heard.has(found.mbid)) continue;
      const candidate = this.#artistCandidate(found, {
        reason: { type: 'similar', artist: source.name },
        weight: weigh({ similarity, score: source.score, genres: found.genres }, taste),
      });
      if (candidate) candidates.push(candidate);
    }
    return candidates;
  }

  /** Records without a score by the artists the person likes. */
  async #records(sources: Source[], taste: Map<string, number>, wanted: number) {
    const candidates: Candidate[] = [];
    for (const source of sources) {
      let found = 0;
      const tries = Math.max(TRIES_PER_SOURCE, wanted);
      const unrated = source.albums.filter(({ mbid }) => !this.#rated.keys.has(`release:${mbid}`));
      for (const album of unrated.slice(0, tries)) {
        if (found === wanted) break;
        const id = await this.#link(album, source);
        if (!id) continue;
        const item = {
          kind: 'release' as const,
          id,
          mbid: album.mbid,
          title: album.title,
          artists: [source.name],
          year: album.year,
          reason: { type: 'more_from' as const, artist: source.name },
        };
        if (await isRated(this.#parts.reviews, this.#userId, item, this.#rated)) continue;
        found++;
        const genres = album.genres.length > 0 ? album.genres : source.genres;
        candidates.push({
          ...item,
          artistKey: source.mbid,
          // The first ones of each artist go before the second ones.
          weight:
            weigh({ similarity: SAME_ARTIST, score: source.score, genres }, taste) - found / 100,
        });
      }
    }
    return candidates;
  }

  /** The best of the group in the genres of the person, and then artists of those genres. */
  async #fill(taste: Map<string, number>, heard: Set<string>, before: Candidate[]) {
    const genres = taste.size > 0 ? [...taste.keys()].slice(0, MAX_GENRES) : ANY_GENRE;
    // Under everything else, and in the order they are found.
    const candidates: Candidate[] = [];
    const nextWeight = () => -1 - candidates.length;
    const group = await bestOfGroup(this.#parts.db, this.#userId, CANDIDATES, genres);
    for (const { id, mbid, title, artists, artistKey, year, genres: own } of group) {
      candidates.push({
        kind: 'release',
        id,
        mbid,
        title: title!,
        artists,
        year,
        reason: { type: 'genre', genre: genres.find((genre) => own.includes(genre))! },
        artistKey: artistKey ?? id,
        weight: nextWeight(),
      });
    }
    const seen = new Set([...heard, ...before.map((candidate) => candidate.artistKey)]);
    let missing = CANDIDATES - choose([...before, ...candidates]).length;
    const each = Math.ceil(missing / genres.length);
    for (const genre of genres) {
      let left = Math.min(each, missing);
      for (const mbid of left > 0 ? await this.#artistsOfGenre(genre) : []) {
        if (left === 0) break;
        if (seen.has(mbid) || NOBODY.has(mbid)) continue;
        seen.add(mbid);
        const found = await this.#artist(mbid);
        const candidate =
          found &&
          this.#artistCandidate(found, {
            reason: { type: 'genre', genre },
            weight: nextWeight(),
          });
        if (!candidate) continue;
        candidates.push(candidate);
        left--;
        missing--;
      }
    }
    return candidates;
  }

  /** Without a page in Spotify there is nothing to open. */
  #artistCandidate(
    { mbid, name, ids }: Artist,
    extra: Pick<Candidate, 'reason' | 'weight'>,
  ): Candidate | undefined {
    const [id] = ids;
    if (!id || [mbid, ...ids].some((one) => this.#rated.keys.has(`artist:${one}`))) return;
    return {
      kind: 'artist',
      id,
      mbid,
      title: name,
      artists: [],
      year: null,
      artistKey: mbid,
      ...extra,
    };
  }

  /** The page of a record: the same title, by the same artist. */
  async #link(album: Album, { ids, name }: Source): Promise<string | undefined> {
    if (ids.length === 0) return undefined;
    const found = await this.#ask('spotify', async () => {
      const { data } = await this.#parts.catalog.search({
        q: album.title.slice(0, 100),
        artist: name.slice(0, 100),
        // Spotify calls some EPs "single".
        kind: album.kind === 'ep' ? 'all' : 'albums',
        offset: 0,
      });
      if (data.spotify === 'down') throw new Error('Spotify is not answering');
      return data.releases;
    });
    return found?.find(
      (release) =>
        normalize(release.title) === normalize(album.title) &&
        release.artists.some((artist) => artist.id && ids.includes(artist.id)) &&
        (album.kind === 'album' || (release.trackCount ?? 0) >= SONGS_IN_EP),
    )?.id;
  }

  async #mbidOf(ids: string[]): Promise<string | undefined> {
    for (const id of ids) {
      const mbid = await this.#musicBrainz(`artist-of:${id}`, async (get) => {
        const link = await get<{ relations?: { artist?: { id: string } }[] }>('/url', {
          resource: `https://open.spotify.com/artist/${id}`,
          inc: 'artist-rels',
        });
        return link?.relations?.find((relation) => relation.artist)?.artist?.id ?? null;
      });
      if (mbid) return mbid;
    }
    return undefined;
  }

  #artist(mbid: string): Promise<Artist | null | undefined> {
    return this.#musicBrainz(`artist:${mbid}`, async (get) => {
      const data = await get<MbArtist>(`/artist/${mbid}`, { inc: 'url-rels genres' });
      return (
        data && {
          // Another one when MusicBrainz joined two that were the same.
          mbid: data.id,
          name: data.name,
          ids: (data.relations ?? []).flatMap(({ ended, url }) => {
            const id = /^https:\/\/open\.spotify\.com\/artist\/([A-Za-z0-9]{22})$/.exec(
              url?.resource ?? '',
            )?.[1];
            return id && !ended ? id : [];
          }),
          genres: names(data.genres),
        }
      );
    });
  }

  /** Without live records or compilations. The best known ones first, by the votes they have. */
  async #albums(mbid: string): Promise<Album[]> {
    const albums = await this.#musicBrainz(`albums:${mbid}`, async (get) => {
      const page = await get<{ 'release-groups': MbRecord[] }>('/release-group', {
        artist: mbid,
        type: 'album|ep',
        inc: 'genres',
        limit: 100,
      });
      const today = new Date().toISOString().slice(0, 10);
      return (page?.['release-groups'] ?? [])
        .filter((record) => {
          const date = record['first-release-date'];
          return date && date <= today && !record['secondary-types']?.length;
        })
        .sort((a, b) => votes(b) - votes(a))
        .map((record): Album => ({
          mbid: record.id,
          title: record.title,
          kind: record['primary-type'] === 'EP' ? 'ep' : 'album',
          year: Number(record['first-release-date']!.slice(0, 4)) || null,
          genres: names(record.genres),
        }));
    });
    return albums ?? [];
  }

  async #artistsOfGenre(genre: string): Promise<string[]> {
    const found = await this.#musicBrainz(`genre:${genre}`, async (get) => {
      const page = await get<{ artists?: { id: string }[] }>('/artist', {
        query: `tag:"${genre.replaceAll('"', '')}"`,
        limit: 50,
      });
      return (page?.artists ?? []).map((artist) => artist.id);
    });
    return found ?? [];
  }

  /** Kept for a week: each new score calculates everything again. */
  #musicBrainz<T>(
    key: string,
    compute: (get: MusicBrainz['get']) => Promise<T>,
  ): Promise<T | undefined> {
    const { cache, mb } = this.#parts;
    return this.#ask('musicbrainz', async () => {
      const { value } = await cache.getOrCompute(
        `mb:2:recommend:${key}`,
        (value: T) => (value === null ? DAY : 7 * DAY),
        () => compute((path, params) => mb.get(path, params)),
      );
      return value;
    });
  }

  /** Undefined when the service is down. The rest goes on without it. */
  async #ask<T>(service: Service, request: () => Promise<T>): Promise<T | undefined> {
    if (this.failed.has(service)) return undefined;
    try {
      return await request();
    } catch (error) {
      this.failed.add(service);
      this.#parts.log.warn({ service, err: error }, 'recommendations go on without a source');
      return undefined;
    }
  }
}

function genresOf(albums: Album[]): string[] {
  const count = new Map<string, number>();
  for (const genre of albums.flatMap((album) => album.genres)) {
    count.set(genre, (count.get(genre) ?? 0) + 1);
  }
  return [...count]
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_GENRES)
    .map(([genre]) => genre);
}
