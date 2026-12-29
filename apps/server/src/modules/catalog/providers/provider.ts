import type { SearchQuery, Track, Player, ArtistSummary, ReleaseSummary } from '@vynlist/shared';

export interface ExternalTrack extends Track {
  id: string;
  isrc: string | null;
}

export interface ExternalRelease extends ReleaseSummary {
  upc: string | null;
  tracks: ExternalTrack[];
}

export interface ArtistRelease extends ReleaseSummary {
  /** `2001`, `2001-07` or `2001-07-24`: only to sort. */
  date: string;
}

export interface SearchResult {
  artists: ArtistSummary[];
  releases: ReleaseSummary[];
  nextOffset: number | null;
}

/** No module calls an external API on its own: they all use this (SPEC 6.3). */
export interface CatalogProvider {
  readonly id: 'spotify' | 'itunes';
  search(query: SearchQuery): Promise<SearchResult>;
  /** Null when it does not exist. */
  release(externalId: string): Promise<ExternalRelease | null>;
  artist(externalId: string): Promise<ArtistSummary | null>;
  /** Every record of the artist. `partial` when the provider stopped answering halfway. */
  discography(externalId: string): Promise<{ partial: boolean; releases: ArtistRelease[] } | null>;
  player(kind: 'release' | 'artist', externalId: string): Player;
}

/** The provider cannot answer now. The app goes on with its own data. */
export class ProviderDown extends Error {
  override readonly name = 'ProviderDown';
}
