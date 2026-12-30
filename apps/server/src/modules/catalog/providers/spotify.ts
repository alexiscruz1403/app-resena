import type { SearchQuery, ArtistSummary, ReleaseSummary } from '@vynlist/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Report } from '../../../lib/services.js';
import {
  type ArtistRelease,
  type ExternalRelease,
  ProviderDown,
  type CatalogProvider,
  type SearchResult,
} from './provider.js';

const TIMEOUT_MS = 5_000;
/** The most Spotify gives per page in a search or a discography. */
const PER_PAGE = 10;
const TRACK_BATCH = 50;
const CONCURRENCY = 4;
const MARKET = 'AR';
/** One request each: when they go together, Spotify leaves records out of some pages. */
const GROUPS = ['album', 'single', 'compilation'] as const;
/** In a search for everything, a few artists first and then the records. */
const ARTISTS_IN_ALL = 3;
/** Spotify cannot filter albums from singles: more pages are read until there is enough to show. */
const PAGES_PER_SEARCH = 3;
const ENOUGH_RESULTS = 5;
const LAST_OFFSET = 990;

interface ApiImage {
  url: string;
  width: number | null;
}
interface ApiArtist {
  id: string;
  name: string;
  images?: ApiImage[];
}
interface ApiAlbum {
  id: string;
  name: string;
  album_type: string;
  total_tracks: number;
  release_date?: string;
  images?: ApiImage[];
  artists: ApiArtist[];
}
interface ApiTrack {
  id: string;
  name: string;
  disc_number: number;
  track_number: number;
  duration_ms: number;
}
interface ApiPage<T> {
  items: (T | null)[];
  next: string | null;
  total: number;
}
interface ApiFullAlbum extends ApiAlbum {
  external_ids?: { upc?: string };
  tracks: ApiPage<ApiTrack>;
}

interface Options {
  apiUrl: string;
  accountsUrl: string;
  clientId: string | undefined;
  clientSecret: string | undefined;
  log: Pick<FastifyBaseLogger, 'warn'>;
  timeoutMs?: number;
  report?: Report;
}

const isPresent = <T>(value: T | null | undefined): value is T => value != null;

/** Covers are shown small: the smallest one that still looks sharp at 150 px on a phone. */
function pickImage(images: ApiImage[] | undefined): string | null {
  const sorted = [...(images ?? [])].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
  return (sorted.find((i) => (i.width ?? 0) >= 300) ?? sorted.at(-1))?.url ?? null;
}

function toSummary(album: ApiAlbum): ReleaseSummary {
  const year = Number(album.release_date?.slice(0, 4));
  return {
    id: album.id,
    title: album.name,
    artists: album.artists.map(({ id, name }) => ({ id, name })),
    kind: album.album_type === 'single' ? 'single' : 'album',
    // Spotify sends 0000 when it does not know the date.
    year: year > 0 ? year : null,
    trackCount: album.total_tracks,
    cover: pickImage(album.images),
  };
}

const toArtist = (artist: ApiArtist): ArtistSummary => ({
  id: artist.id,
  name: artist.name,
  image: pickImage(artist.images),
});

/** Client Credentials flow: the key and the token never leave the server. */
export class Spotify implements CatalogProvider {
  readonly id = 'spotify';
  readonly #options: Options;
  #token: { value: string; expiresAt: number } | undefined;
  #pendingToken: Promise<string> | undefined;
  #pausedUntil = 0;

  constructor(options: Options) {
    this.#options = options;
  }

  async search({ q, kind, artist, offset }: SearchQuery): Promise<SearchResult> {
    // A quote would close the filter.
    const filter = artist ? ` artist:"${artist.replaceAll('"', ' ').trim()}"` : '';
    const page = (type: string, offset: number) =>
      this.#get<{ albums?: ApiPage<ApiAlbum>; artists?: ApiPage<ApiArtist> }>('/search', {
        q: type === 'artist' ? q : q + filter,
        type,
        offset,
        limit: PER_PAGE,
      });

    if (kind === 'artists') {
      const response = await page('artist', offset);
      return {
        artists: (response?.artists?.items ?? []).filter(isPresent).map(toArtist),
        releases: [],
        nextOffset: this.#nextOffset(response?.artists, offset),
      };
    }

    // With an artist filter, a list of other artists only gets in the way.
    const withArtists = kind === 'all' && offset === 0 && !artist;
    const releases: ReleaseSummary[] = [];
    let artists: ArtistSummary[] = [];
    let nextOffset: number | null = offset;
    for (let pagesRead = 0; pagesRead < PAGES_PER_SEARCH && nextOffset !== null; pagesRead++) {
      const start: number = nextOffset;
      const response = await page(withArtists && pagesRead === 0 ? 'album,artist' : 'album', start);
      if (response?.artists) {
        artists = response.artists.items.filter(isPresent).slice(0, ARTISTS_IN_ALL).map(toArtist);
      }
      for (const release of (response?.albums?.items ?? []).filter(isPresent).map(toSummary)) {
        const wanted = kind === 'all' || (release.kind === 'single') === (kind === 'singles');
        if (wanted) releases.push(release);
      }
      nextOffset = this.#nextOffset(response?.albums, start);
      if (kind === 'all' || releases.length >= ENOUGH_RESULTS) break;
    }
    return { artists, releases, nextOffset };
  }

  async release(id: string): Promise<ExternalRelease | null> {
    const album = await this.#get<ApiFullAlbum>(`/albums/${id}`);
    if (!album) return null;
    const tracks = album.tracks.items.filter(isPresent);
    const rest = await this.#pages<ApiTrack>(
      `/albums/${id}/tracks`,
      album.tracks.items.length,
      album.tracks.total,
      TRACK_BATCH,
    );
    // A record with songs missing would look complete.
    if (rest.failure) throw rest.failure;
    tracks.push(...rest.items);

    const isrc = await this.#isrc(tracks.map((track) => track.id));
    return {
      ...toSummary(album),
      upc: album.external_ids?.upc ?? null,
      tracks: tracks.map((track) => ({
        id: track.id,
        disc: track.disc_number,
        position: track.track_number,
        title: track.name,
        durationMs: track.duration_ms,
        isrc: isrc.get(track.id) ?? null,
      })),
    };
  }

  async artist(id: string): Promise<ArtistSummary | null> {
    const artist = await this.#get<ApiArtist>(`/artists/${id}`);
    return artist && toArtist(artist);
  }

  async discography(id: string) {
    const path = `/artists/${id}/albums`;
    const releases = new Map<string, ArtistRelease>();
    let partial = false;
    for (const include_groups of GROUPS) {
      let albums: ApiAlbum[];
      try {
        const first = await this.#get<ApiPage<ApiAlbum>>(path, {
          include_groups,
          limit: PER_PAGE,
        });
        if (!first) return null;
        const rest = await this.#pages<ApiAlbum>(path, first.items.length, first.total, PER_PAGE, {
          include_groups,
        });
        albums = [...first.items.filter(isPresent), ...rest.items];
        if (rest.failure) partial = true;
      } catch (error) {
        if (!(error instanceof ProviderDown) || releases.size === 0) throw error;
        partial = true;
        break;
      }
      for (const album of albums) {
        releases.set(album.id, { ...toSummary(album), date: album.release_date ?? '' });
      }
    }
    return { partial, releases: [...releases.values()] };
  }

  player(kind: 'release' | 'artist', id: string) {
    return kind === 'release'
      ? {
          embedUrl: `https://open.spotify.com/embed/album/${id}`,
          url: `https://open.spotify.com/album/${id}`,
        }
      : { embedUrl: null, url: `https://open.spotify.com/artist/${id}` };
  }

  #nextOffset(page: ApiPage<unknown> | undefined, offset: number): number | null {
    const next = offset + PER_PAGE;
    return page?.next && next <= LAST_OFFSET ? next : null;
  }

  /** The rest of a list, a few pages at a time. After a failure it keeps what it already has. */
  async #pages<T>(
    path: string,
    start: number,
    total: number,
    limit: number,
    params: Record<string, string> = {},
  ): Promise<{ items: T[]; failure: ProviderDown | undefined }> {
    const items: T[] = [];
    // An empty first page with a total would never move forward.
    if (start === 0) return { items, failure: undefined };
    const starts: number[] = [];
    for (let offset = start; offset < total; offset += limit) starts.push(offset);
    while (starts.length > 0) {
      const batch = await Promise.allSettled(
        starts
          .splice(0, CONCURRENCY)
          .map((offset) => this.#get<ApiPage<T>>(path, { ...params, limit, offset })),
      );
      let failure: ProviderDown | undefined;
      for (const response of batch) {
        if (response.status === 'fulfilled') {
          items.push(...(response.value?.items ?? []).filter(isPresent));
        } else if (response.reason instanceof ProviderDown) failure = response.reason;
        else throw response.reason;
      }
      if (failure) return { items, failure };
    }
    return { items, failure: undefined };
  }

  /** Without the ISRC the record is still useful, so a failure here does not stop it. */
  async #isrc(ids: string[]): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    try {
      for (let i = 0; i < ids.length; i += TRACK_BATCH) {
        const response = await this.#get<{
          tracks: ({ external_ids?: { isrc?: string } } | null)[];
        }>('/tracks', { ids: ids.slice(i, i + TRACK_BATCH).join(',') });
        // One slot per requested id, in order. The id inside can be another one.
        response?.tracks.forEach((track, n) => {
          const id = ids[i + n];
          const isrc = track?.external_ids?.isrc;
          if (id && isrc) result.set(id, isrc.replaceAll('-', '').toUpperCase());
        });
      }
    } catch (error) {
      if (!(error instanceof ProviderDown)) throw error;
      this.#options.log.warn({ reason: error.message }, 'spotify did not give the ISRC');
    }
    return result;
  }

  /** Null for a 404. Anything else that is not an answer is a ProviderDown. */
  async #get<T>(path: string, params: Record<string, string | number> = {}) {
    const url = new URL(this.#options.apiUrl + path);
    url.searchParams.set('market', MARKET);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, String(value));
    }
    for (let attempt = 0; ; attempt++) {
      const wait = this.#pausedUntil - Date.now();
      if (wait > 0) throw new ProviderDown(`paused for ${Math.ceil(wait / 1000)} s`);
      const token = await this.#getToken();
      const response = await this.#fetch(url, { headers: { authorization: `Bearer ${token}` } });
      if (response.ok) return this.#json<T>(response);
      await response.body?.cancel();
      if (response.status === 404) return null;
      if (response.status === 401 && attempt === 0) {
        // Several requests can fail with the same token: only the first one drops it.
        if (this.#token?.value === token) this.#token = undefined;
        continue;
      }
      if (response.status === 429) this.#pause(response);
      if (response.status === 403) {
        this.#options.log.warn('spotify answered 403: check that the owner still has Premium');
      }
      throw new ProviderDown(`status ${response.status}`);
    }
  }

  #pause(response: Response): void {
    const seconds = Number(response.headers.get('retry-after')) || 5;
    this.#pausedUntil = Math.max(this.#pausedUntil, Date.now() + seconds * 1000);
    this.#options.log.warn({ seconds }, 'spotify asked to wait');
  }

  async #getToken(): Promise<string> {
    if (this.#token && this.#token.expiresAt > Date.now()) return this.#token.value;
    this.#pendingToken ??= this.#requestToken().finally(() => (this.#pendingToken = undefined));
    return this.#pendingToken;
  }

  async #requestToken(): Promise<string> {
    const { clientId, clientSecret, accountsUrl } = this.#options;
    if (!clientId || !clientSecret) throw new ProviderDown('missing credentials');
    const response = await this.#fetch(new URL(`${accountsUrl}/api/token`), {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
      },
      body: new URLSearchParams({ grant_type: 'client_credentials' }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429) this.#pause(response);
      throw new ProviderDown(`token status ${response.status}`);
    }
    const data = await this.#json<{ access_token: string; expires_in: number }>(response);
    // A minute early, so it never expires on the way.
    this.#token = {
      value: data.access_token,
      expiresAt: Date.now() + (data.expires_in - 60) * 1000,
    };
    return data.access_token;
  }

  async #fetch(url: URL, init: RequestInit): Promise<Response> {
    try {
      const signal = AbortSignal.timeout(this.#options.timeoutMs ?? TIMEOUT_MS);
      const response = await fetch(url, { ...init, signal });
      this.#options.report?.(response.status);
      return response;
    } catch (error) {
      this.#options.report?.(null);
      throw new ProviderDown('no answer', { cause: error });
    }
  }

  async #json<T>(response: Response): Promise<T> {
    try {
      return (await response.json()) as T;
    } catch (error) {
      throw new ProviderDown('unreadable answer', { cause: error });
    }
  }
}
