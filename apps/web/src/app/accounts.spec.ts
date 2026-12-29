import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { type Me, TERMS_VERSION } from '@vynlist/shared';
import { routes } from './app.routes';
import { me } from './core/me.fixture';
import { sessionInterceptor } from './core/session';

async function openPage(path: string, person: Me | null) {
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([sessionInterceptor])),
      provideHttpClientTesting(),
      provideRouter(routes, withComponentInputBinding()),
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const router = TestBed.inject(Router);
  const harness = await RouterTestingHarness.create();
  const element = harness.fixture.nativeElement as HTMLElement;
  const respond = async (url: string, body: unknown, status = 200) => {
    const found = await vi.waitFor(() => {
      harness.detectChanges();
      const requests = http.match((request) => request.urlWithParams === url);
      expect(requests).not.toHaveLength(0);
      return requests[0]!;
    });
    found.flush(body as object, { status, statusText: 'x' });
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
    return found.request;
  };
  const navigation = harness.navigateByUrl(path);
  let done = false;
  void navigation.then(() => (done = true));
  await vi.waitFor(() => {
    TestBed.tick();
    for (const request of http.match('/api/auth/session')) request.flush({ me: person });
    for (const request of http.match('/api/health')) {
      request.flush({ status: 'ok', version: 'x', catalog: true, services: {} });
    }
    expect(done).toBe(true);
    // The first test also loads the page, which is slow on a busy machine.
  }, 10_000);
  const field = (label: string) => {
    const found = [...element.querySelectorAll('label')].find((item) =>
      item.textContent.trim().startsWith(label),
    )!;
    return element.querySelector<HTMLInputElement>(`[id="${found.htmlFor}"]`)!;
  };
  const write = (label: string, text: string) => {
    const input = field(label);
    input.value = text;
    input.dispatchEvent(new Event('input'));
    harness.detectChanges();
  };
  const press = async (text: string) => {
    [...element.querySelectorAll('button')]
      .find((button) => button.textContent.trim() === text)!
      .click();
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
  };
  return { element, field, harness, http, press, respond, router, write };
}

describe('who can open each page', () => {
  it.each([
    ['/account', null, '/login?next=%2Faccount'],
    ['/search?q=marea', null, '/login?next=%2Fsearch%3Fq%3Dmarea'],
    ['/admin/platform', null, '/login?next=%2Fadmin%2Fplatform'],
    ['/admin/platform', me, '/'],
    ['/admin/platform', { ...me, role: 'admin' as const }, '/admin/platform'],
    ['/login', me, '/'],
    ['/account', { ...me, termsAccepted: false }, '/accept-terms?next=%2Faccount'],
    ['/accept-terms', null, '/login'],
    ['/account', me, '/account'],
    ['/terms', null, '/terms'],
  ])('%s', async (path, person, end) => {
    const { router } = await openPage(path, person);
    expect(router.url).toBe(end);
  });

  it('goes to sign in, with a notice, when the session ends', async () => {
    const { element, respond, router } = await openPage('/profile/ana', me);
    await respond('/api/profiles/ana', { error: 'unauthenticated', message: 'x' }, 401);
    await vi.waitFor(() => expect(router.url).toBe('/login?next=%2Fprofile%2Fana&notice=closed'));
    expect(element.textContent).toContain('Se cerró la sesión en este dispositivo');
  });
});

describe('register', () => {
  const token = 'a'.repeat(43);

  it('puts each error next to its field and keeps what was written', async () => {
    const { element, field, press, respond, write } = await openPage(`/invite#${token}`, null);
    await respond(`/api/invitations/${token}`, { status: 'ok' });
    write('Nombre', 'Tomi');
    write('Usuario', 'Tomí');
    write('Email', 'tomi');
    write('Contraseña', 'corta');
    // Nothing is wrong until the person sends it.
    expect(element.querySelector('[aria-invalid]')).toBeNull();
    await press('Crear cuenta');
    expect(element.textContent).toContain('letras minúsculas sin tilde');
    expect(element.textContent).toContain('Tiene que ser como nombre@correo.com');
    expect(element.textContent).toContain('Usá al menos 10 caracteres. Lleva 5.');
    expect(element.textContent).toContain('hace falta que los aceptes');
    expect(field('Nombre').getAttribute('aria-invalid')).toBeNull();
    expect(field('Usuario').getAttribute('aria-invalid')).toBe('true');

    write('Usuario', 'tomi');
    write('Email', 'tomi@example.com');
    write('Contraseña', 'una frase larga');
    element.querySelector<HTMLInputElement>('[type=checkbox]')!.click();
    await press('Crear cuenta');
    const sent = await respond(
      '/api/auth/register',
      {
        error: 'username_taken',
        message: 'x',
        details: [{ field: 'username', message: 'Ya hay alguien con @tomi. Probá con otro.' }],
      },
      409,
    );
    expect(sent.body).toMatchObject({
      invitation: token,
      username: 'tomi',
      termsVersion: TERMS_VERSION,
    });
    expect(sent.body).not.toHaveProperty('terms');
    expect(element.textContent).toContain('Ya hay alguien con @tomi.');
    expect(field('Contraseña').value).toBe('una frase larga');
  });

  it('keeps what was written after reading the terms', async () => {
    const { field, harness, respond, write } = await openPage(`/invite#${token}`, null);
    await respond(`/api/invitations/${token}`, { status: 'ok' });
    write('Nombre', 'Tomi');
    await harness.navigateByUrl('/terms');
    const back = harness.navigateByUrl(`/invite#${token}`);
    await back;
    await respond(`/api/invitations/${token}`, { status: 'ok' });
    expect(field('Nombre').value).toBe('Tomi');
  });

  it('explains an invitation that does not work', async () => {
    const { element, respond } = await openPage(`/invite#${token}`, null);
    await respond(`/api/invitations/${token}`, { status: 'expired' });
    expect(element.querySelector('h1')?.textContent).toBe('La invitación venció');
    expect(element.querySelector('form')).toBeNull();
  });
});

describe('edit profile', () => {
  it('keeps the draft on another page, and cancelling can be undone', async () => {
    const { field, harness, press, router, write } = await openPage('/profile/edit', me);
    write('Nombre', 'Ana María');
    await harness.navigateByUrl('/account');
    await harness.navigateByUrl('/profile/edit');
    expect(field('Nombre').value).toBe('Ana María');

    await press('Cancelar');
    await vi.waitFor(() => expect(router.url).toBe('/profile/ana'));
    const { Toasts } = await import('./shared/toasts');
    TestBed.inject(Toasts).undo();
    await vi.waitFor(() => expect(router.url).toBe('/profile/edit'));
    harness.detectChanges();
    expect(field('Nombre').value).toBe('Ana María');
  });

  it('saves and shows the new name', async () => {
    const { press, respond, router, write } = await openPage('/profile/edit', me);
    write('Nombre', '  ');
    await press('Guardar cambios');
    write('Nombre', 'Ana B');
    await press('Guardar cambios');
    const sent = await respond('/api/me', { ...me, name: 'Ana B' });
    expect(sent.body).toEqual({ name: 'Ana B', bio: '' });
    await vi.waitFor(() => expect(router.url).toBe('/profile/ana'));
  });
});

it('a private profile only shows the card', async () => {
  const { element, respond } = await openPage('/profile/lu', me);
  await respond('/api/profiles/lu', {
    access: 'limited',
    username: 'lu',
    name: 'Lu',
    photo: null,
    follow: 'none',
    followsMe: false,
  });
  expect(element.textContent).toContain('@lu');
  expect(element.querySelector('h1')?.textContent).toContain('Perfil privado');
  expect(element.textContent).toContain('Este perfil es privado');
  expect(element.textContent).not.toContain('Editar perfil');
});
