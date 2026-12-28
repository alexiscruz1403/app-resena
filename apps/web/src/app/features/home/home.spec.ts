import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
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
  const salud = (estado: string, catalogo = false) => ({
    status: estado,
    version: 'x',
    catalog: catalogo,
    services: {},
  });

  it.each([
    ['ok', 'El servicio funciona.'],
    ['degraded', 'El servicio funciona, más lento que lo habitual.'],
  ])('explains the state %s', async (estado, texto) => {
    const { fixture, element, http } = setup();
    expect(element.textContent).toContain('Comprobando');
    http.expectOne('/api/health').flush(salud(estado));
    await fixture.whenStable();
    expect(element.querySelector('[role=status]')?.textContent).toBe(texto);
    expect(element.querySelector('button')).toBeNull();
  });

  it('lets the person retry when the service is down', async () => {
    const { fixture, element, http } = setup();
    http
      .expectOne('/api/health')
      .flush(salud('down'), { status: 503, statusText: 'Service Unavailable' });
    await fixture.whenStable();
    expect(element.textContent).toContain('El servicio no responde');

    element.querySelector('button')?.click();
    fixture.detectChanges();
    http.expectOne('/api/health').flush(salud('ok'));
    await fixture.whenStable();
    expect(element.textContent).toContain('El servicio funciona.');
  });

  it.each([
    [true, 1],
    [false, 0],
  ])('offers the search only with the catalog open: %s', async (abierto, enlaces) => {
    const { fixture, element, http } = setup();
    http.expectOne('/api/health').flush(salud('ok', abierto));
    await fixture.whenStable();
    expect(element.querySelectorAll('a[href="/search"]')).toHaveLength(enlaces);
  });
});
