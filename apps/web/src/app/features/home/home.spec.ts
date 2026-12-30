import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { me } from '../../core/me.fixture';
import type { Recommendations } from '@vinlist/shared';
import { Connection } from '../../core/connection';
import { openPage, stubScreen } from '../page.fixture';
import { Home } from './home';

describe('Home', () => {
  const setup = () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const fixture = TestBed.createComponent(Home);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    return { fixture, element, http: TestBed.inject(HttpTestingController) };
  };
  const health = (status: string, catalog = false) => ({
    status,
    version: 'x',
    catalog,
    services: {},
  });

  it.each([
    ['ok', ''],
    ['degraded', 'El servicio funciona, más lento que lo habitual.'],
  ])('explains the state %s', async (status, text) => {
    const { fixture, element, http } = setup();
    expect(element.textContent).not.toContain('Comprobando');
    http.expectOne('/api/auth/session').flush({ me: null });
    http.expectOne('/api/health').flush(health(status));
    await fixture.whenStable();
    expect(element.querySelector('[role=status]')?.textContent).toBe(text);
    expect(element.querySelector('button')).toBeNull();
  });

  it('lets the person retry when the service is down', async () => {
    const { fixture, element, http } = setup();
    http.expectOne('/api/auth/session').flush({ me: null });
    http
      .expectOne('/api/health')
      .flush(health('down'), { status: 503, statusText: 'Service Unavailable' });
    await fixture.whenStable();
    expect(element.textContent).toContain('El servicio no responde');

    element.querySelector('button')?.click();
    fixture.detectChanges();
    expect(element.textContent).toContain('Comprobando');
    http.expectOne('/api/auth/session').flush({ me: null });
    http.expectOne('/api/health').flush(health('ok'));
    await fixture.whenStable();
    expect(element.querySelector('[role=status]')?.textContent).toBe('');
  });

  it.each([
    [true, 1],
    [false, 0],
  ])('offers the search only with the catalog open: %s', async (open, links) => {
    const { fixture, element, http } = setup();
    http.expectOne('/api/auth/session').flush({ me });
    http.expectOne('/api/health').flush(health('ok', open));
    await vi.waitFor(() => {
      fixture.detectChanges();
      const asked = http.match('/api/recommendations');
      expect(asked).toHaveLength(open ? 1 : 0);
      asked[0]?.flush({ status: 'locked', rated: 0, group: [] } satisfies Recommendations);
      for (const request of http.match('/api/me/current')) request.flush({ releaseId: null });
    });
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(element.querySelectorAll('a[href="/search"]')).toHaveLength(links);
    });
  });

  it('only offers to sign in to a visitor', async () => {
    const { fixture, element, http } = setup();
    http.expectOne('/api/auth/session').flush({ me: null });
    http.expectOne('/api/health').flush(health('ok', true));
    await fixture.whenStable();
    expect(element.querySelector('a[href="/login"]')).not.toBeNull();
    expect(element.querySelector('a[href="/search"]')).toBeNull();
  });
});

describe('the record to go on with', () => {
  beforeEach(() => stubScreen(true));
  afterEach(() => vi.unstubAllGlobals());

  const track = (position: number) => ({
    disc: 1,
    position,
    title: `Tema ${position}`,
    durationMs: null,
  });
  const song = (position: number, score: number | null) => ({
    disc: 1,
    position,
    trackId: `t${position}`,
    id: null,
    version: 0,
    score,
    body: null,
    alsoIn: [],
  });
  const details = {
    id: 'marea',
    title: 'Marea',
    artists: [{ id: 'costa', name: 'Costa' }],
    year: 2020,
    kind: 'album',
    cover: null,
    genres: [],
    tracks: [track(1), track(2)],
    player: null,
    spotify: 'ok',
    savable: true,
  };
  const own = {
    id: 'r',
    version: 1,
    score: 8,
    body: null,
    rated: 1,
    total: 2,
    songs: [song(1, 8), song(2, null)],
  };

  it('opens with it, and with its first song without a score', async () => {
    const { element, respond } = await openPage('/');
    await respond('/api/me/current', { releaseId: 'marea' });
    await respond('/api/resources/release/marea', details);
    await respond('/api/reviews/release/marea', own);
    const section = element.querySelector('app-current-record')!;
    expect(section.querySelector('h2')?.textContent).toContain('Marea');
    expect(section.querySelector('app-vinyl svg')?.getAttribute('aria-label')).toBe(
      'Marea: tu puntaje es 8.0, 1 de 2 canciones, parcial',
    );
    expect(section.querySelectorAll('app-vinyl .arc')).toHaveLength(1);
    const links = [...section.querySelectorAll('a.btn')].map((link) => [
      link.textContent?.trim(),
      link.getAttribute('href'),
    ]);
    expect(links).toEqual([
      ['Puntuar “Tema 2”', '/release/marea?song=t2'],
      ['Ver el disco', '/release/marea'],
    ]);
    expect(element.textContent).not.toContain('Buscar música');
  });

  it('without one, invites to look for music', async () => {
    const { element, respond } = await openPage('/');
    await respond('/api/me/current', { releaseId: null });
    expect(element.querySelector('app-current-record')?.textContent?.trim()).toBe('');
    expect(element.textContent).toContain('Buscar música');
  });

  it('without a connection nor that record saved, offers the saved ones', async () => {
    const { element, respond } = await openPage('/');
    TestBed.inject(Connection).state.set('offline');
    await respond('/api/me/current', { releaseId: 'marea' });
    await respond('/api/resources/release/marea', null, 503);
    await respond('/api/reviews/release/marea', null, 503);
    expect(element.querySelector('app-current-record')?.textContent?.trim()).toBe('');
    expect(element.querySelector('a[href="/saved"]')?.textContent).toContain('Ver guardados');
    expect(element.textContent).not.toContain('Buscar música');
  });
});
