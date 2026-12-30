import type { Artist, Release } from '@vinlist/shared';
import type { OwnCatalog } from './own-catalog.js';
import type { CatalogResult, ReviewCatalog } from './service.js';

/**
 * The catalog for what a device keeps: never asks Spotify, whose content cannot be stored
 * (docs/LEGAL.md). What MusicBrainz does not know has no title.
 */
export class OfflineCatalog implements ReviewCatalog {
  readonly #own: OwnCatalog;

  constructor(own: OwnCatalog) {
    this.#own = own;
  }

  async release(id: string): Promise<CatalogResult<Release> | null> {
    const [own, genres] = await Promise.all([this.#own.release(id), this.#own.releaseGenres(id)]);
    // The same record can have several ids: the one it was asked with is the one of its page.
    return (
      own && {
        data: { ...own, id, spotify: 'none', genres, player: null, savable: true },
        hit: false,
      }
    );
  }

  async artist(id: string): Promise<CatalogResult<Artist> | null> {
    const [own, genres] = await Promise.all([this.#own.artist(id), this.#own.artistGenres(id)]);
    return own && { data: { ...own, spotify: 'none', genres, player: null }, hit: false };
  }

  cover(): Promise<null> {
    return Promise.resolve(null);
  }

  /** Only Spotify has the ones of a record nobody registered. */
  identifiers(): Promise<null> {
    return Promise.resolve(null);
  }
}
