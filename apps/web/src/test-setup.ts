import 'fake-indexeddb/auto';

/** jsdom has no media queries. A test that needs others uses its own. */
globalThis.matchMedia ??= ((media: string) => ({
  media,
  matches: false,
  addEventListener: () => undefined,
  removeEventListener: () => undefined,
})) as unknown as typeof matchMedia;
