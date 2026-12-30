import type { BaseLogger } from 'pino';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Cache } from '../lib/cache.js';
import type { Report } from '../lib/services.js';

const TIMEOUT_MS = 5_000;
const DAY = 86_400;
/** The one its own site uses. */
const ALGORITHM =
  'session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30';
/** The documented address does not say how similar each one is. */
const UNKNOWN_SIMILARITY = 0.5;

export interface SimilarArtist {
  mbid: string;
  /** From 0 to 1. */
  similarity: number;
}

interface Options {
  url: string;
  /** Says how similar each artist is, but it is experimental: it can change or go away. */
  labsUrl: string;
  /** Name, version and a contact, as they ask. */
  userAgent: string;
  cache: Cache;
  log: Pick<BaseLogger, 'debug'>;
  /** Their limit is one request per second. */
  intervalMs?: number;
  report?: Report;
}

/** Artists that the same people listen to. Only the worker uses it, one request at a time. */
export class ListenBrainz {
  readonly #options: Options;
  #next = 0;

  constructor(options: Options) {
    this.#options = options;
  }

  /** The most similar first. Throws when neither address answers. */
  async similar(mbid: string): Promise<SimilarArtist[]> {
    const { value } = await this.#options.cache.getOrCompute(
      `lb:1:similar:${mbid}`,
      (list: SimilarArtist[]) => (list.length > 0 ? 7 * DAY : DAY),
      async () => {
        const scored = await this.#scored(mbid).catch((error: unknown) => {
          this.#options.log.debug({ err: error }, 'listenbrainz labs failed');
          return [];
        });
        return scored.length > 0 ? scored : this.#unscored(mbid);
      },
    );
    return value;
  }

  async #scored(mbid: string): Promise<SimilarArtist[]> {
    const rows = await this.#get<{ artist_mbid: string; score: number }[]>(
      `${this.#options.labsUrl}/similar-artists/json`,
      { artist_mbids: mbid, algorithm: ALGORITHM },
    );
    if (!Array.isArray(rows)) return [];
    const found = rows.filter((row) => row.artist_mbid !== mbid && row.score > 0);
    const best = Math.max(...found.map((row) => row.score));
    return found
      .map((row) => ({
        mbid: row.artist_mbid,
        // The first ones are far above the rest: without the root, the rest would all be the same.
        similarity: Math.sqrt(row.score / best),
      }))
      .sort((a, b) => b.similarity - a.similarity);
  }

  async #unscored(mbid: string): Promise<SimilarArtist[]> {
    const byArtist = await this.#get<Record<string, unknown>>(
      `${this.#options.url}/lb-radio/artist/${mbid}`,
      {
        mode: 'easy',
        max_similar_artists: 30,
        max_recordings_per_artist: 1,
        pop_begin: 0,
        pop_end: 100,
      },
    );
    return Object.keys(byArtist ?? {})
      .filter((other) => other !== mbid)
      .map((other) => ({ mbid: other, similarity: UNKNOWN_SIMILARITY }));
  }

  /** Null for an artist it does not know. */
  async #get<T>(address: string, params: Record<string, string | number>): Promise<T | null> {
    const { intervalMs = 1_100, userAgent, report } = this.#options;
    const url = new URL(address);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    await sleep(Math.max(0, this.#next - Date.now()));
    this.#next = Date.now() + intervalMs;
    const response = await fetch(url, {
      headers: { 'user-agent': userAgent, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch((error: unknown) => {
      report?.(null);
      throw error;
    });
    report?.(response.status);
    if (response.ok) return (await response.json()) as T;
    await response.body?.cancel();
    if (response.status === 404 || response.status === 400) return null;
    throw new Error(`ListenBrainz is not answering: status ${response.status}`);
  }
}
