import { Location } from '@angular/common';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import type { SearchResponse, Release, Discography, ReleaseSummary } from '@vinlist/shared';
import { Toasts } from '../../shared/toasts';
import { openPage, stubScreen } from '../page.fixture';

const summary = (id: string, title: string): ReleaseSummary => ({
  id,
  title,
  artists: [{ id: 'costa', name: 'Costa' }],
  kind: 'album',
  year: 2020,
  trackCount: 1,
  cover: null,
});
const release: Release = {
  ...summary('marea', 'Marea'),
  spotify: 'ok',
  genres: ['rock'],
  tracks: [{ disc: 1, position: 1, title: 'Orilla', durationMs: 61_000 }],
  player: {
    embedUrl: 'https://open.spotify.com/embed/album/marea',
    url: 'https://open.spotify.com/album/marea',
  },
  savable: true,
};
const list = (page: number): Discography => ({
  spotify: 'ok',
  partial: false,
  counts: { all: 11, album: 11, ep: 0, single: 0, other: 0 },
  page,
  pages: 2,
  total: 11,
  releases: [summary(`d${page}`, `Disco ${page}`)],
});

/** jsdom has no layout: each test decides when the end of the list is near. */
const observers = new Set<{ callback: IntersectionObserverCallback }>();
class FakeObserver {
  constructor(readonly callback: IntersectionObserverCallback) {}
  observe() {
    observers.add(this);
  }
  disconnect() {
    observers.delete(this);
  }
}
beforeEach(() => {
  observers.clear();
  vi.stubGlobal('IntersectionObserver', FakeObserver);
  stubScreen(false);
});
afterEach(() => vi.unstubAllGlobals());

async function reachEnd() {
  await vi.waitFor(() => expect(observers.size).toBe(1));
  for (const { callback } of observers) {
    callback(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      null as unknown as IntersectionObserver,
    );
  }
}

describe('record page', () => {
  it('loads nothing from Spotify before the button is pressed', async () => {
    const { element, respond, press } = await openPage('/release/marea');
    expect(element.textContent).toContain('Cargando el disco');
    await respond('/api/resources/release/marea', release);

    expect(element.querySelector('h1')?.textContent).toBe('Marea');
    const facts = element.querySelector('app-resource-facts')!;
    expect([...facts.querySelectorAll('span')].map((e) => e.textContent)).toEqual([
      'Álbum',
      '2020',
    ]);
    expect(facts.querySelector('ul[aria-label="Géneros"] li')?.textContent?.trim()).toBe('rock');
    expect(element.textContent).toContain('1:01');
    expect(element.querySelector('app-cover svg')).not.toBeNull();
    expect(element.querySelector('iframe')).toBeNull();
    expect(element.querySelector<HTMLAnchorElement>('app-player a')?.href).toBe(
      release.player!.url,
    );

    await press('Escuchar 30 segundos');
    expect(element.querySelector('iframe')?.src).toBe(release.player!.embedUrl);
  });

  it.each([
    [1, '352px'],
    [5, '454px'],
    [12, '520px'],
  ])('gives the player of %i songs room on a phone', async (songs, height) => {
    const { element, respond, press } = await openPage('/release/marea');
    const tracks = Array.from({ length: songs }, (_, i) => ({
      ...release.tracks[0]!,
      position: i + 1,
    }));
    await respond('/api/resources/release/marea', { ...release, tracks });
    await press('Escuchar 30 segundos');
    const frame = element.querySelector('iframe')!;
    expect(frame.style.getPropertyValue('--player-height')).toBe(height);
  });

  it('says that Spotify is down, and keeps the rest', async () => {
    const { element, respond } = await openPage('/release/marea');
    await respond('/api/resources/release/marea', { ...release, spotify: 'down' });
    expect(element.textContent).toContain('Spotify no responde.');
    expect(element.textContent).toContain('Orilla');
    expect(element.querySelector('app-spotify-credit')).toBeNull();
  });

  it('retries after an error', async () => {
    const { element, respond, press } = await openPage('/release/marea');
    await respond('/api/resources/release/marea', {}, 503);
    expect(element.textContent).toContain('No pudimos cargar el disco');
    await press('Reintentar');
    await respond('/api/resources/release/marea', release);
    expect(element.querySelector('h1')?.textContent).toBe('Marea');
  });

  it('refreshes, and keeps what there was when it fails', async () => {
    const { element, respond, press } = await openPage('/release/marea');
    const paths = ['/api/reviews/release/marea', '/api/resources/release/marea/reviews'];
    await respond('/api/resources/release/marea', release);
    for (const path of paths) await respond(path, {}, 404);
    await press('Refrescar');
    expect(element.textContent).toContain('Refrescando…');
    await respond('/api/resources/release/marea', {}, 500);
    expect(element.querySelector('h1')?.textContent).toBe('Marea');
    expect(TestBed.inject(Toasts).current()?.text).toContain('No pudimos refrescar');

    await press('Refrescar');
    await respond('/api/resources/release/marea', { ...release, title: 'Marea alta' });
    expect(element.querySelector('h1')?.textContent).toBe('Marea');
    await respond(paths[0]!, { songs: [] });
    await respond(paths[1]!, { average: null, top: [] });
    expect(element.querySelector('h1')?.textContent).toBe('Marea alta');
    expect(element.textContent).not.toContain('Refrescando…');
  });

  it('goes to the search when there is no page before', async () => {
    const { respond, press } = await openPage('/release/marea');
    await respond('/api/resources/release/marea', release);
    await press('Volver');
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/search'));
  });

  it('says when it does not exist', async () => {
    const { element, respond } = await openPage('/release/nada');
    await respond('/api/resources/release/nada', {}, 404);
    expect(element.textContent).toContain('No encontramos este disco');
  });
});

describe('search page', () => {
  const search = (extra: Partial<SearchResponse> = {}): SearchResponse => ({
    spotify: 'ok',
    artists: [],
    releases: [summary('marea', 'Marea'), summary('deluxe', 'Marea (Deluxe)')],
    nextOffset: null,
    ...extra,
  });
  const url = '/api/search?q=marea&kind=all&offset=0';

  it('puts the versions under one result', async () => {
    const { element, respond } = await openPage('/search?q=marea');
    await respond(url, search());
    expect(element.querySelector('[role=status]')?.textContent).toBe('1 resultado');
    expect(element.querySelector('a[href="/release/deluxe"]')?.textContent).toContain('Deluxe');
  });

  it('keeps the text after an error, and retries', async () => {
    const { element, respond, press } = await openPage('/search?q=marea');
    await respond(url, {}, 503);
    expect(element.textContent).toContain('No pudimos buscar');
    expect(element.querySelector<HTMLInputElement>('#q')?.value).toBe('marea');
    await press('Reintentar');
    await respond(url, search({ releases: [] }));
    await respond('/api/users?q=marea', { people: [] });
    expect(element.textContent).toContain('Sin resultados');
  });

  it('adds the next page to the list', async () => {
    const { element, respond } = await openPage('/search?q=marea');
    await respond(url, search({ nextOffset: 10 }));
    await reachEnd();
    await respond(
      '/api/search?q=marea&kind=all&offset=10',
      search({ releases: [summary('arena', 'Arena')] }),
    );
    // The result, its two versions and the new one.
    expect(element.querySelectorAll('a[href^="/release/"]')).toHaveLength(4);
    expect(observers.size).toBe(0);
  });

  it('keeps the results when the next page fails, and retries only when asked', async () => {
    const { element, respond, press } = await openPage('/search?q=marea');
    await respond(url, search({ nextOffset: 10 }));
    await reachEnd();
    await respond('/api/search?q=marea&kind=all&offset=10', {}, 503);
    expect(element.textContent).toContain('No pudimos buscar');
    expect(element.querySelector('a[href="/release/marea"]')).not.toBeNull();
    expect(observers.size).toBe(0);
    await press('Reintentar');
    await respond(
      '/api/search?q=marea&kind=all&offset=10',
      search({ releases: [summary('arena', 'Arena')] }),
    );
    expect(element.querySelector('a[href="/release/arena"]')).not.toBeNull();
  });

  it('stops after three pages with nothing new', async () => {
    const { element, respond } = await openPage('/search?q=marea');
    await respond(url, search({ releases: [], nextOffset: 10 }));
    for (const offset of [10, 20]) {
      await reachEnd();
      await respond(
        `/api/search?q=marea&kind=all&offset=${offset}`,
        search({ releases: [], nextOffset: offset + 10 }),
      );
    }
    expect(observers.size).toBe(0);
    await respond('/api/users?q=marea', { people: [] });
    expect(element.textContent).toContain('Sin resultados');
  });
});

describe('artist page', () => {
  const artist = {
    spotify: 'ok',
    id: 'costa',
    name: 'Costa',
    image: null,
    genres: [],
    player: { embedUrl: null, url: 'https://open.spotify.com/artist/costa' },
  };
  const page1 = '/api/artists/costa/releases?page=1';
  const page2 = '/api/artists/costa/releases?page=2';
  const has = (element: HTMLElement, id: string) =>
    element.querySelector(`a[href="/release/${id}"]`) !== null;

  it('adds the rest of the discography', async () => {
    const { element, respond, press } = await openPage('/artist/costa');
    await respond('/api/resources/artist/costa', artist);
    await respond(page1, list(1));
    expect(element.textContent).toContain('Álbumes (11)');
    expect(element.textContent).toContain('1 de 11 discos');

    await reachEnd();
    await respond(page2, {}, 503);
    expect(element.textContent).toContain('No pudimos cargar más discos');
    expect(has(element, 'd1')).toBe(true);
    await press('Reintentar');
    await respond(page2, list(2));
    expect(has(element, 'd1') && has(element, 'd2')).toBe(true);
    expect(element.textContent).toContain('11 de 11 discos');
    expect(observers.size).toBe(0);
  });

  it('starts again with another filter', async () => {
    const { element, respond, press } = await openPage('/artist/costa');
    await respond('/api/resources/artist/costa', artist);
    await respond(page1, list(1));
    await press('Álbumes');
    await respond('/api/artists/costa/releases?kind=album&page=1', {
      ...list(1),
      releases: [summary('otro', 'Otro')],
    });
    expect(has(element, 'otro')).toBe(true);
    expect(has(element, 'd1')).toBe(false);
  });

  it('refreshes what was kept from before, from the first page', async () => {
    const { element, respond, press, harness } = await openPage('/artist/costa');
    TestBed.inject(Router).setUpLocationChangeListener();
    const own = '/api/reviews/artist/costa';
    const reviews = '/api/resources/artist/costa/reviews';
    await respond('/api/resources/artist/costa', artist);
    await respond(page1, list(1));
    await respond(own, {}, 404);
    await respond(reviews, { average: null, top: [] });
    element.querySelector<HTMLAnchorElement>('a[href="/release/d1"]')!.click();
    await respond('/api/resources/release/d1', release);
    await press('Volver');
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(has(element, 'd1')).toBe(true);
    });
    await respond(own, {}, 404);
    await respond(reviews, { average: null, top: [] });

    await press('Refrescar');
    await respond('/api/resources/artist/costa', { ...artist, name: 'Costa Sur' });
    await respond(own, { score: null, songs: { average: null, count: 0 } });
    await respond(reviews, { average: null, top: [] });
    await respond(page1, { ...list(1), releases: [summary('nuevo', 'Nuevo')] });
    expect(element.querySelector('h1')?.textContent).toBe('Costa Sur');
    expect(has(element, 'nuevo')).toBe(true);
    expect(has(element, 'd1')).toBe(false);
  });

  it('shows everything at once when going back, without asking again', async () => {
    const { element, respond, harness } = await openPage('/artist/costa');
    TestBed.inject(Router).setUpLocationChangeListener();
    await respond('/api/resources/artist/costa', artist);
    await respond(page1, list(1));
    await reachEnd();
    await respond(page2, list(2));
    await respond('/api/reviews/artist/costa', {}, 503);
    await respond('/api/resources/artist/costa/reviews', { average: null, top: [] });
    element.querySelector<HTMLAnchorElement>('a[href="/release/d2"]')!.click();
    await respond('/api/resources/release/d2', release);
    await respond('/api/reviews/release/d2', {}, 503);
    await respond('/api/resources/release/d2/reviews', {}, 503);
    TestBed.inject(Location).back();
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(has(element, 'd2')).toBe(true);
    });
    expect(has(element, 'd1')).toBe(true);
    expect(element.textContent).toContain('Nadie lo reseñó con texto todavía.');
    // Only the scores can have changed.
    await respond('/api/reviews/artist/costa', {}, 503);
    await respond('/api/resources/artist/costa/reviews', { average: null, top: [] });
    TestBed.inject(HttpTestingController).verify({ ignoreCancelled: true });
  });
});

describe('filters', () => {
  const found = (id: string, title: string): SearchResponse => ({
    spotify: 'ok',
    artists: [],
    releases: [summary(id, title)],
    nextOffset: 10,
  });
  const all = '/api/search?q=marea&kind=all&offset=0';
  const singles = '/api/search?q=marea&kind=singles&offset=0';
  const has = (element: HTMLElement, id: string) =>
    element.querySelector(`a[href="/release/${id}"]`) !== null;

  it('keep the results until the ones of the new filter arrive', async () => {
    const { element, respond, press, http, harness } = await openPage('/search?q=marea');
    await respond(all, found('marea', 'Marea'));
    await press('Sencillos');
    await vi.waitFor(() => {
      harness.detectChanges();
      expect(element.querySelector('section[aria-busy=true]')).not.toBeNull();
    });
    expect(has(element, 'marea')).toBe(true);
    await respond(singles, found('orilla', 'Orilla'));
    expect(has(element, 'marea')).toBe(false);
    expect(has(element, 'orilla')).toBe(true);
    expect(element.querySelector('section[aria-busy]')).toBeNull();
    http.expectNone((request) => request.url === '/api/search');
  });

  it('do not show the results of another filter after an error', async () => {
    const { element, respond, press } = await openPage('/search?q=marea');
    await respond(all, found('marea', 'Marea'));
    await press('Sencillos');
    await respond(singles, {}, 503);
    expect(element.textContent).toContain('No pudimos buscar');
    expect(has(element, 'marea')).toBe(false);
    await press('Reintentar');
    await respond(singles, found('orilla', 'Orilla'));
    expect(has(element, 'orilla')).toBe(true);
  });
});

it('goes home while the catalog is closed', async () => {
  const { element } = await openPage('/release/marea', false);
  expect(element.querySelector('app-home')).not.toBeNull();
});
