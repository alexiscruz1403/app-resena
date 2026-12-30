import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import type { Me } from '@vinlist/shared';
import { routes } from '../app.routes';
import { LocalDb } from '../core/local-db';
import { me } from '../core/me.fixture';

/** jsdom has no media queries: each test decides if there is room for the score card. */
export function stubScreen(wide: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('width') ? wide : true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

export async function openPage(path: string, catalog = true, person: Me | null = me) {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      provideRouter(routes, withComponentInputBinding()),
    ],
  });
  // The database outlives each test.
  await (await TestBed.inject(LocalDb).open()).forget();
  const http = TestBed.inject(HttpTestingController);
  const harness = await RouterTestingHarness.create();
  let done = false;
  const navigation = harness.navigateByUrl(path).then(() => (done = true));
  await vi.waitFor(() => {
    TestBed.tick();
    for (const session of http.match('/api/auth/session')) session.flush({ me: person });
    for (const health of http.match('/api/health')) {
      health.flush({
        status: 'ok',
        version: 'x',
        catalog,
        services: { database: 'ok', cache: 'ok' },
      });
    }
    expect(done).toBe(true);
    // The first test also loads the page, which is slow on a busy machine.
  }, 10_000);
  await navigation;
  const element = harness.fixture.nativeElement as HTMLElement;
  const respond = async (url: string, body: unknown, status = 200) => {
    await vi.waitFor(() => {
      harness.detectChanges();
      // One that was cancelled does not count.
      const found = http
        .match((request) => request.urlWithParams === url)
        .filter((request) => !request.cancelled);
      expect(found, url).toHaveLength(1);
      found[0]!.flush(body as object, { status, statusText: 'x' });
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
