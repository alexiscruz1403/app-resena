import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Busqueda, Disco, Discografia, ResumenDisco } from '@vynlist/shared';
import { routes } from '../../app.routes';

const resumen = (id: string, titulo: string): ResumenDisco => ({
  id,
  title: titulo,
  artists: [{ id: 'costa', name: 'Costa' }],
  kind: 'album',
  year: 2020,
  trackCount: 1,
  cover: null,
});
const disco: Disco = {
  ...resumen('marea', 'Marea'),
  spotify: 'ok',
  genres: ['rock'],
  tracks: [{ disc: 1, position: 1, title: 'Orilla', durationMs: 61_000 }],
  player: {
    embedUrl: 'https://open.spotify.com/embed/album/marea',
    url: 'https://open.spotify.com/album/marea',
  },
};
const lista = (pagina: number): Discografia => ({
  spotify: 'ok',
  partial: false,
  counts: { all: 11, album: 11, ep: 0, single: 0, other: 0 },
  page: pagina,
  pages: 2,
  total: 11,
  releases: [resumen(`d${pagina}`, `Disco ${pagina}`)],
});

async function abrir(ruta: string, catalogo = true) {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter(routes, withComponentInputBinding()),
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  const navegacion = harness.navigateByUrl(ruta);
  await vi.waitFor(() => {
    TestBed.tick();
    http.expectOne('/api/health').flush({
      status: 'ok',
      version: 'x',
      catalog: catalogo,
      services: { database: 'ok', cache: 'ok' },
    });
  });
  await navegacion;
  const element = harness.fixture.nativeElement as HTMLElement;
  const responder = async (url: string, cuerpo: unknown, status = 200) => {
    await vi.waitFor(() => {
      harness.detectChanges();
      http
        .expectOne((pedido) => pedido.urlWithParams === url)
        .flush(cuerpo as object, { status, statusText: 'x' });
    });
    // Not whenStable(): another request can still be waiting.
    await new Promise((listo) => setTimeout(listo));
    harness.detectChanges();
  };
  const tocar = async (texto: string) => {
    [...element.querySelectorAll('button')]
      .find((boton) => boton.textContent?.includes(texto))!
      .click();
    harness.detectChanges();
  };
  return { element, responder, tocar, harness };
}

describe('record page', () => {
  it('loads nothing from Spotify before the button is pressed', async () => {
    const { element, responder, tocar } = await abrir('/release/marea');
    expect(element.textContent).toContain('Cargando el disco');
    await responder('/api/resources/release/marea', disco);

    expect(element.querySelector('h1')?.textContent).toBe('Marea');
    expect(element.textContent).toContain('Álbum, 2020, rock');
    expect(element.textContent).toContain('1:01');
    expect(element.querySelector('app-tapa svg')).not.toBeNull();
    expect(element.querySelector('iframe')).toBeNull();
    expect(element.querySelector<HTMLAnchorElement>('app-reproductor a')?.href).toBe(
      disco.player.url,
    );

    await tocar('Escuchar 30 segundos');
    expect(element.querySelector('iframe')?.src).toBe(disco.player.embedUrl);
  });

  it('says that Spotify is down, and keeps the rest', async () => {
    const { element, responder } = await abrir('/release/marea');
    await responder('/api/resources/release/marea', { ...disco, spotify: 'down' });
    expect(element.textContent).toContain('Spotify no responde.');
    expect(element.textContent).toContain('Orilla');
    expect(element.querySelector('app-credito-spotify')).toBeNull();
  });

  it('retries after an error', async () => {
    const { element, responder, tocar } = await abrir('/release/marea');
    await responder('/api/resources/release/marea', {}, 503);
    expect(element.textContent).toContain('No pudimos cargar el disco');
    await tocar('Reintentar');
    await responder('/api/resources/release/marea', disco);
    expect(element.querySelector('h1')?.textContent).toBe('Marea');
  });

  it('says when it does not exist', async () => {
    const { element, responder } = await abrir('/release/nada');
    await responder('/api/resources/release/nada', {}, 404);
    expect(element.textContent).toContain('No encontramos este disco');
  });
});

describe('search page', () => {
  const busqueda = (extra: Partial<Busqueda> = {}): Busqueda => ({
    spotify: 'ok',
    artists: [],
    releases: [resumen('marea', 'Marea'), resumen('deluxe', 'Marea (Deluxe)')],
    nextOffset: null,
    ...extra,
  });
  const url = '/api/search?q=marea&kind=all&offset=0';

  it('puts the versions under one result', async () => {
    const { element, responder } = await abrir('/search?q=marea');
    await responder(url, busqueda());
    expect(element.querySelector('[role=status]')?.textContent).toBe('1 resultado');
    expect(element.querySelector('a[href="/release/deluxe"]')?.textContent).toContain('Deluxe');
  });

  it('keeps the text after an error, and retries', async () => {
    const { element, responder, tocar } = await abrir('/search?q=marea');
    await responder(url, {}, 503);
    expect(element.textContent).toContain('No pudimos buscar');
    expect(element.querySelector<HTMLInputElement>('#q')?.value).toBe('marea');
    await tocar('Reintentar');
    await responder(url, busqueda({ releases: [] }));
    expect(element.textContent).toContain('Sin resultados');
  });

  it('adds the next page to the list', async () => {
    const { element, responder, tocar } = await abrir('/search?q=marea');
    await responder(url, busqueda({ nextOffset: 10 }));
    await tocar('Ver más');
    await responder(
      '/api/search?q=marea&kind=all&offset=10',
      busqueda({ releases: [resumen('arena', 'Arena')] }),
    );
    // The result, its two versions and the new one.
    expect(element.querySelectorAll('a[href^="/release/"]')).toHaveLength(4);
  });
});

it('pages the discography of an artist', async () => {
  const { element, responder, tocar } = await abrir('/artist/costa');
  await responder('/api/resources/artist/costa', {
    spotify: 'ok',
    id: 'costa',
    name: 'Costa',
    image: null,
    genres: [],
    player: { embedUrl: null, url: 'https://open.spotify.com/artist/costa' },
  });
  await responder('/api/artists/costa/releases?page=1', lista(1));
  expect(element.textContent).toContain('Álbumes (11)');
  expect(element.textContent).toContain('1 a 1 de 11');
  await tocar('Siguiente');
  await responder('/api/artists/costa/releases?page=2', lista(2));
  expect(element.querySelector('a[href="/release/d2"]')).not.toBeNull();
});

it('goes home while the catalog is closed', async () => {
  const { element } = await abrir('/release/marea', false);
  expect(element.querySelector('app-home')).not.toBeNull();
});
