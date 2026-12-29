import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { SearchResponse, Release, Discography, ReleaseSummary } from '@vynlist/shared';
import { routes } from '../../app.routes';
import { me } from '../../core/me.fixture';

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

async function openPage(path: string, catalog = true) {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter(routes, withComponentInputBinding()),
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  const navigation = harness.navigateByUrl(path);
  await vi.waitFor(() => {
    TestBed.tick();
    for (const session of http.match('/api/auth/session')) session.flush({ me });
    http.expectOne('/api/health').flush({
      status: 'ok',
      version: 'x',
      catalog,
      services: { database: 'ok', cache: 'ok' },
    });
  });
  await navigation;
  const element = harness.fixture.nativeElement as HTMLElement;
  const respond = async (url: string, body: unknown, status = 200) => {
    await vi.waitFor(() => {
      harness.detectChanges();
      http
        .expectOne((request) => request.urlWithParams === url)
        .flush(body as object, { status, statusText: 'x' });
    });
    // Not whenStable(): another request can still be waiting.
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
  };
  const press = async (text: string) => {
    [...element.querySelectorAll('button')]
      .find((button) => button.textContent?.includes(text))!
      .click();
    harness.detectChanges();
  };
  return { element, respond, press, harness };
}

describe('record page', () => {
  it('loads nothing from Spotify before the button is pressed', async () => {
    const { element, respond, press } = await openPage('/release/marea');
    expect(element.textContent).toContain('Cargando el disco');
    await respond('/api/resources/release/marea', release);

    expect(element.querySelector('h1')?.textContent).toBe('Marea');
    expect(element.textContent).toContain('Álbum, 2020, rock');
    expect(element.textContent).toContain('1:01');
    expect(element.querySelector('app-cover svg')).not.toBeNull();
    expect(element.querySelector('iframe')).toBeNull();
    expect(element.querySelector<HTMLAnchorElement>('app-player a')?.href).toBe(
      release.player!.url,
    );

    await press('Escuchar 30 segundos');
    expect(element.querySelector('iframe')?.src).toBe(release.player!.embedUrl);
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
    expect(element.textContent).toContain('Sin resultados');
  });

  it('adds the next page to the list', async () => {
    const { element, respond, press } = await openPage('/search?q=marea');
    await respond(url, search({ nextOffset: 10 }));
    await press('Ver más');
    await respond(
      '/api/search?q=marea&kind=all&offset=10',
      search({ releases: [summary('arena', 'Arena')] }),
    );
    // The result, its two versions and the new one.
    expect(element.querySelectorAll('a[href^="/release/"]')).toHaveLength(4);
  });
});

it('pages the discography of an artist', async () => {
  const { element, respond, press } = await openPage('/artist/costa');
  await respond('/api/resources/artist/costa', {
    spotify: 'ok',
    id: 'costa',
    name: 'Costa',
    image: null,
    genres: [],
    player: { embedUrl: null, url: 'https://open.spotify.com/artist/costa' },
  });
  await respond('/api/artists/costa/releases?page=1', list(1));
  expect(element.textContent).toContain('Álbumes (11)');
  expect(element.textContent).toContain('1 a 1 de 11');
  await press('Siguiente');
  await respond('/api/artists/costa/releases?page=2', list(2));
  expect(element.querySelector('a[href="/release/d2"]')).not.toBeNull();
});

it('goes home while the catalog is closed', async () => {
  const { element } = await openPage('/release/marea', false);
  expect(element.querySelector('app-home')).not.toBeNull();
});
