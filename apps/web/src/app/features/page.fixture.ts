import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../app.routes';
import { me } from '../core/me.fixture';

/** jsdom has no media queries: each test decides if there is room for the score card. */
export function stubScreen(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('width') ? wide : true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

export async function openPage(path: string, catalog = true) {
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
    // The first test also loads the page, which is slow on a busy machine.
  }, 10_000);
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
  return { element, respond, press, harness, http };
}
