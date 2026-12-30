import type {
  Artist,
  SearchResponse,
  SearchQuery,
  Release,
  Discography,
  ReleaseSummary,
  ReleaseKind,
} from '@vinlist/shared';
import { normalize } from '@vinlist/shared';
import type { BaseLogger } from 'pino';
import type { Queue } from '../../jobs/queue.js';
import type { Cache } from '../../lib/cache.js';
import { correct, type KnownRelease, paginate } from './discography.js';
import { isOwnId, type OwnCatalog } from './own-catalog.js';
import type { ReleaseIdentifiers } from './register.js';
import { ProviderDown, type CatalogProvider } from './providers/provider.js';

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Everything from Spotify is under `spotify:`, so it can be emptied at once (ADM-10). */
const keys = {
  search: ({ q, kind, artist, offset }: SearchQuery) =>
    `spotify:3:search:${JSON.stringify([normalize(q) || q, kind, artist?.toLowerCase() ?? '', offset])}`,
  resource: (kind: 'release' | 'artist', id: string) => `spotify:3:${kind}:${id}`,
  discography: (id: string) => `spotify:3:releases:${id}`,
};

export const musicBrainzKeys = {
  /** MusicBrainz does not know it: no need to ask again for a while. */
  noMatch: (kind: 'release' | 'artist', id: string) => `mb:2:no-match:${kind}:${id}`,
  releases: (id: string) => `mb:2:releases:${id}`,
};
export const MUSICBRAINZ_TTL = 7 * DAY;

/** `hit` says whether what comes from Spotify was already in Redis. */
export interface CatalogResult<T> {
  data: T;
  hit: boolean;
}

/** What the reviews need of the catalog. */
export type ReviewCatalog = Pick<Catalog, 'release' | 'artist' | 'identifiers' | 'cover'>;

export class Catalog {
  readonly #provider: CatalogProvider;
  readonly #own: OwnCatalog;
  readonly #cache: Cache;
  readonly #queue: Pick<Queue, 'enrich'>;
  readonly #log: Pick<BaseLogger, 'warn'>;

  constructor(parts: {
    provider: CatalogProvider;
    own: OwnCatalog;
    cache: Cache;
    queue: Pick<Queue, 'enrich'>;
    log: Pick<BaseLogger, 'warn'>;
  }) {
    this.#provider = parts.provider;
    this.#own = parts.own;
    this.#cache = parts.cache;
    this.#queue = parts.queue;
    this.#log = parts.log;
  }

  async search(query: SearchQuery): Promise<CatalogResult<SearchResponse>> {
    const external = await this.#attempt(() =>
      this.#cache.getOrCompute(
        keys.search(query),
        () => DAY,
        () => this.#provider.search(query),
      ),
    );
    if (!external) {
      return { data: { spotify: 'down', ...(await this.#own.search(query)) }, hit: false };
    }
    const { value, hit } = external;
    // What Spotify does not have goes first, only once.
    const [releases, manual] = await Promise.all([
      this.#withKnownData(value.releases),
      query.offset === 0 ? this.#own.search(query, true) : undefined,
    ]);
    return {
      data: {
        spotify: 'ok',
        ...value,
        artists: [...(manual?.artists ?? []), ...value.artists],
        releases: [...(manual?.releases ?? []), ...releases],
      },
      hit,
    };
  }

  /** Null when it does not exist. Throws ProviderDown when there is nothing to show. */
  async release(id: string): Promise<CatalogResult<Release> | null> {
    if (isOwnId(id)) {
      const [own, genres] = await Promise.all([this.#own.release(id), this.#own.releaseGenres(id)]);
      return (
        own && {
          data: { ...own, spotify: 'none', genres, player: null, savable: true },
          hit: false,
        }
      );
    }
    const external = await this.#attempt(() => this.#external(id));
    const player = this.#provider.player('release', id);
    if (!external) {
      const [own, genres] = await Promise.all([this.#own.release(id), this.#own.releaseGenres(id)]);
      if (!own) throw new ProviderDown('nothing of our own to show');
      return {
        data: { ...own, spotify: 'down', genres, player, savable: true },
        hit: false,
      };
    }
    const { value: release, hit } = external;
    if (!release) return null;
    const [data, genres] = await Promise.all([this.#own.data([id]), this.#own.releaseGenres(id)]);
    const known = data.get(id);
    if (!known) {
      await this.#enrich({
        kind: 'release',
        id,
        upc: release.upc,
        artists: release.artists.flatMap((artist) => artist.id ?? []),
        tracks: release.tracks.map((p) => ({
          id: p.id,
          disc: p.disc,
          position: p.position,
          isrc: p.isrc,
        })),
      });
    }
    return {
      data: {
        ...withKnownData(release, known),
        spotify: 'ok',
        genres,
        player,
        savable: known !== undefined,
      },
      hit,
    };
  }

  /**
   * Only the identifiers of a record of Spotify, which can be stored. Null when it does not exist.
   * Throws ProviderDown.
   */
  async identifiers(id: string): Promise<ReleaseIdentifiers | null> {
    const { value: release } = await this.#external(id);
    return (
      release && {
        id,
        artists: release.artists.flatMap((artist) => artist.id ?? []),
        tracks: release.tracks.map(({ id, disc, position, isrc }) => ({
          id,
          disc,
          position,
          isrc,
        })),
      }
    );
  }

  /** Only the picture, of something nobody opened: MusicBrainz is not asked about it. */
  async cover(kind: 'release' | 'artist', id: string): Promise<string | null> {
    if (isOwnId(id)) return null;
    const external = await this.#attempt(async () =>
      kind === 'release'
        ? (await this.#external(id)).value?.cover
        : (await this.#externalArtist(id)).value?.image,
    );
    return external ?? null;
  }

  #externalArtist(id: string) {
    return this.#cache.getOrCompute(
      keys.resource('artist', id),
      (artist) => (artist ? HOUR : 5 * MINUTE),
      () => this.#provider.artist(id),
    );
  }

  #external(id: string) {
    return this.#cache.getOrCompute(
      keys.resource('release', id),
      (release) => (release ? HOUR : 5 * MINUTE),
      () => this.#provider.release(id),
    );
  }

  async artist(id: string): Promise<CatalogResult<Artist> | null> {
    if (isOwnId(id)) {
      const [own, genres] = await Promise.all([this.#own.artist(id), this.#own.artistGenres(id)]);
      return own && { data: { ...own, spotify: 'none', genres, player: null }, hit: false };
    }
    const external = await this.#attempt(() => this.#externalArtist(id));
    const player = this.#provider.player('artist', id);
    const genres = await this.#own.artistGenres(id);
    if (!external) {
      const own = await this.#own.artist(id);
      if (!own) throw new ProviderDown('nothing of our own to show');
      return {
        data: { ...own, spotify: 'down', genres, player },
        hit: false,
      };
    }
    const { value: artist, hit } = external;
    if (!artist) return null;
    if ((await this.#cache.read(musicBrainzKeys.releases(id))) === undefined) {
      await this.#enrich({ kind: 'artist', id });
    }
    return { data: { ...artist, spotify: 'ok', genres, player }, hit };
  }

  async discography(
    id: string,
    kind: ReleaseKind | undefined,
    page: number,
  ): Promise<CatalogResult<Discography> | null> {
    if (isOwnId(id)) {
      if (!(await this.#own.artist(id))) return null;
      const releases = await this.#own.releasesOf(id);
      return {
        data: { spotify: 'ok', partial: false, ...paginate(releases, kind, page) },
        hit: false,
      };
    }
    const external = await this.#attempt(() =>
      this.#cache.getOrCompute(
        keys.discography(id),
        (list) => (list && !list.partial ? DAY : 5 * MINUTE),
        () => this.#provider.discography(id),
      ),
    );
    if (!external) {
      const releases = await this.#own.releasesOf(id);
      if (releases.length === 0) throw new ProviderDown('nothing of our own to show');
      return {
        data: { spotify: 'down', partial: true, ...paginate(releases, kind, page) },
        hit: false,
      };
    }
    const { value: list, hit } = external;
    if (!list) return null;
    const knownReleases = await this.#cache.read<KnownRelease[]>(musicBrainzKeys.releases(id));
    // What is already registered was matched by its identifiers, so it goes over the title.
    const [known, manual] = await Promise.all([
      this.#withKnownData(correct(list.releases, knownReleases ?? [])),
      this.#own.releasesOf(id, true),
    ]);
    const releases = [...known, ...manual];
    return {
      data: { spotify: 'ok', partial: list.partial, ...paginate(releases, kind, page) },
      hit,
    };
  }

  async #enrich(job: Parameters<Queue['enrich']>[0]): Promise<void> {
    const noMatchKey = musicBrainzKeys.noMatch(job.kind, job.id);
    if ((await this.#cache.read(noMatchKey)) === undefined) await this.#queue.enrich(job);
  }

  async #withKnownData<T extends ReleaseSummary>(releases: T[]): Promise<T[]> {
    const data = await this.#own.data(releases.map((release) => release.id));
    return releases.map((release) => withKnownData(release, data.get(release.id)));
  }

  /** Undefined when Spotify is down. */
  async #attempt<T>(get: () => Promise<T>): Promise<T | undefined> {
    try {
      return await get();
    } catch (error) {
      if (!(error instanceof ProviderDown)) throw error;
      this.#log.warn({ reason: error.message }, 'spotify is not answering');
      return undefined;
    }
  }
}

/** The year of Spotify can be the one of a reissue, and some of its singles are EPs. */
function withKnownData<T extends ReleaseSummary>(
  release: T,
  known: { kind: ReleaseKind; year: number | null } | undefined,
): T {
  return known ? { ...release, kind: known.kind, year: known.year ?? release.year } : release;
}
