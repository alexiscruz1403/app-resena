import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { me } from '../../core/me.fixture';
import type { Recommendations } from '@vynlist/shared';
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
    ['ok', 'El servicio funciona.'],
    ['degraded', 'El servicio funciona, más lento que lo habitual.'],
  ])('explains the state %s', async (status, text) => {
    const { fixture, element, http } = setup();
    expect(element.textContent).toContain('Comprobando');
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
    http.expectOne('/api/auth/session').flush({ me: null });
    http.expectOne('/api/health').flush(health('ok'));
    await fixture.whenStable();
    expect(element.textContent).toContain('El servicio funciona.');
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
    });
    await fixture.whenStable();
    expect(element.querySelectorAll('a[href="/search"]')).toHaveLength(links);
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
