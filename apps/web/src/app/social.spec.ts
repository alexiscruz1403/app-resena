import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type { AdminReport, FullProfile, Person, Review, ReviewPage } from '@vynlist/shared';
import { Reporting } from './core/reporting';
import { Reactions } from './core/reactions';
import { ReportCase } from './features/admin/report-case';
import { openPage, stubScreen } from './features/page.fixture';
import { ReportDialog } from './features/reports/report-dialog';
import { Confirm, ConfirmDialog } from './shared/confirm';
import { Toasts } from './shared/toasts';

const id = (n: number) => `0190a1b2-0000-7000-8000-${String(n).padStart(12, '0')}`;
const review = (n: number, extra: Partial<Review> = {}): Review => ({
  id: id(n),
  kind: 'artist',
  score: 8,
  body: `Texto ${n}`,
  version: 1,
  date: '2026-03-04T12:00:00.000Z',
  hidden: false,
  likes: 2,
  liked: false,
  commentCount: 1,
  tracks: null,
  songs: null,
  author: { username: 'lola', name: 'Lola', photo: null },
  isMine: false,
  resource: {
    id: 'costa',
    title: 'Costa',
    artists: [],
    release: null,
    year: null,
    genres: [],
    cover: null,
    fromSpotify: false,
  },
  ...extra,
});
const lola: Person = {
  username: 'lola',
  name: 'Lola',
  photo: null,
  isPublic: true,
  isMe: false,
  follow: 'none',
};
const profile: FullProfile = {
  access: 'full',
  username: 'lola',
  name: 'Lola',
  photo: null,
  bio: null,
  isPublic: true,
  isMe: false,
  hidden: false,
  follow: 'none',
  followsMe: false,
  counts: { reviews: 1, followers: 2, following: 3 },
  best: [],
  worst: [],
};
const NO_REVIEWS = { reviews: [], next: null };

const observers = new Set<IntersectionObserverCallback>();
beforeEach(() => {
  observers.clear();
  stubScreen(true);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(readonly callback: IntersectionObserverCallback) {}
      observe() {
        observers.add(this.callback);
      }
      disconnect() {
        observers.delete(this.callback);
      }
    },
  );
  // jsdom has the element, but not its methods.
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});
afterEach(() => vi.unstubAllGlobals());

const toast = () => TestBed.inject(Toasts).current()?.text;
const reachEnd = async () => {
  await vi.waitFor(() => expect(observers.size).toBe(1));
  for (const callback of observers) {
    callback([{ isIntersecting: true } as IntersectionObserverEntry], null!);
  }
};

describe('feed', () => {
  it('offers people to follow when there is nobody yet', async () => {
    const { element, respond, press } = await openPage('/feed');
    await respond('/api/feed', NO_REVIEWS);
    await respond('/api/users', { people: [lola] });
    await respond('/api/profiles/ana/following', { people: [] });
    expect(element.textContent).toContain('Todavía no seguís a nadie.');
    await press('Seguir');
    await respond('/api/following/lola', { follow: 'following' });
    expect(element.textContent).toContain('Siguiendo');
    expect(toast()).toBe('Seguís a Lola');
  });

  it('brings more at the end, without repeating, and retries', async () => {
    const { element, respond, press } = await openPage('/feed');
    const after = '2026-03-04T12:00:00.000000Z_x';
    await respond('/api/feed', { reviews: [review(1), review(2)], next: after });
    await reachEnd();
    await respond(`/api/feed?after=${after}`, {}, 503);
    expect(element.textContent).toContain('No pudimos cargar más reseñas');
    expect(element.querySelectorAll('app-review-item')).toHaveLength(2);
    await press('Reintentar');
    await respond(`/api/feed?after=${after}`, { reviews: [review(2), review(3)], next: null });
    expect(element.querySelectorAll('app-review-item')).toHaveLength(3);
    expect(element.textContent).toContain('No hay más reseñas.');
  });

  it('opens a review from its text and from its score', async () => {
    const { element, respond } = await openPage('/feed');
    await respond('/api/feed', { reviews: [review(1)], next: null });
    const links = [...element.querySelectorAll(`app-review-item a[href="/review/${id(1)}"]`)].map(
      (link) => link.getAttribute('aria-label') ?? link.textContent.trim(),
    );
    expect(links).toContain('Texto 1');
    expect(links).toContain('Puntaje: 8.0. Ver la reseña de Lola');
  });

  it('shows a like at once, and takes it back if it fails', async () => {
    const { element, respond, harness } = await openPage('/feed');
    await respond('/api/feed', { reviews: [review(1)], next: null });
    const like = element.querySelector<HTMLButtonElement>('button.like')!;
    like.click();
    harness.detectChanges();
    expect([like.textContent?.trim(), like.ariaPressed]).toEqual(['3', 'true']);
    await respond(`/api/reviews/${id(1)}/like`, {}, 500);
    expect([like.textContent?.trim(), like.ariaPressed]).toEqual(['2', 'false']);
  });
});

describe('profile', () => {
  it('goes from asking to follow a private one to seeing it', async () => {
    const { element, respond, press } = await openPage('/profile/lola');
    const card = { username: 'lola', name: 'Lola', photo: null, access: 'limited' };
    await respond('/api/profiles/lola', { ...card, follow: 'none', followsMe: true });
    expect(element.textContent).toContain('@lola, te sigue');
    expect(element.querySelector('h1')?.textContent).toContain('Perfil privado');
    await press('Pedir seguir');
    await respond('/api/following/lola', { follow: 'pending' });
    expect(toast()).toBe('Le enviaste una solicitud a Lola');
    await respond('/api/profiles/lola', { ...card, follow: 'pending', followsMe: true });
    expect(element.textContent).toContain('Cuando Lola acepte tu solicitud');
    await press('Solicitud enviada');
    await respond('/api/following/lola', null, 204);
    expect(toast()).toBe('Solicitud cancelada');
  });

  it('asks before leaving a private one, which would need a request again', async () => {
    const { respond, press, http } = await openPage('/profile/lola');
    await respond('/api/profiles/lola', { ...profile, isPublic: false, follow: 'following' });
    await press('Siguiendo');
    const confirm = TestBed.inject(Confirm);
    expect(confirm.question()?.heading).toBe('¿Dejar de seguir a Lola?');
    confirm.answer(false);
    await new Promise((resolve) => setTimeout(resolve));
    http.expectNone('/api/following/lola');
  });

  it('blocks after asking, and only offers to undo it', async () => {
    const { element, respond, press } = await openPage('/profile/lola');
    await respond('/api/profiles/lola', profile);
    expect(element.querySelector('h1 app-icon')).toBeNull();
    expect(element.textContent).not.toMatch(/perfil p(úblico|rivado)/i);
    await press('Bloquear');
    TestBed.inject(Confirm).answer(true);
    await respond('/api/blocks/lola', null, 204);
    await respond('/api/profiles/lola', {
      access: 'blocked',
      username: 'lola',
      name: 'Lola',
      photo: null,
    });
    expect(element.querySelector('h1')?.textContent).toBe('Bloqueaste a Lola');
    expect(element.textContent).not.toContain('Seguir');
  });

  it('the own one has the requests, and the hidden content', async () => {
    const { element, respond, press } = await openPage('/profile/ana');
    await respond('/api/profiles/ana', { ...profile, username: 'ana', name: 'Ana', isMe: true });
    await respond('/api/me/hidden', { items: [{ kind: 'review' }] });
    await respond('/api/follow-requests', { people: [lola] });
    expect(element.textContent).toContain('1 solicitud de seguimiento');
    expect(element.textContent).toContain('La administración ocultó 1 publicación tuya.');
    expect(element.textContent).not.toContain('Denunciar perfil');
    await press('Aceptar');
    await respond('/api/follow-requests/lola', null, 204);
    expect(toast()).toBe('Lola ya puede ver tu perfil');
    await respond('/api/follow-requests', { people: [] });
    expect(element.textContent).not.toContain('solicitud de seguimiento');
  });
});

it('a visitor only sees the card of a public profile', async () => {
  const { element, respond, http } = await openPage('/profile/lola', true, null);
  await respond('/api/public/profiles/lola', { username: 'lola', name: 'Lola', photo: null });
  expect(element.querySelector('h1')?.textContent).toBe('Lola');
  expect(element.querySelector('a[href="/login?next=%2Fprofile%2Flola"]')).not.toBeNull();
  http.expectNone('/api/profiles/lola');
});

it('a visitor gets the same answer for a private profile and for none', async () => {
  const { element, respond } = await openPage('/profile/lola', true, null);
  await respond('/api/public/profiles/lola', {}, 404);
  expect(element.textContent).toContain('Este perfil no está disponible');
  expect(element.textContent).not.toContain('Lola');
});

describe('comments', () => {
  const comment = {
    id: id(9),
    author: { username: 'ana', name: 'Ana', photo: null },
    isMine: true,
    body: 'Coincido',
    createdAt: '2026-03-04T12:00:00.000Z',
    edited: false,
    hidden: false,
  };
  const open = async (extra: Partial<ReviewPage> = {}) => {
    const page = await openPage(`/review/${id(1)}`);
    const data = { ...review(1), commentCount: 0, comments: [], ...extra };
    await page.respond(`/api/reviews/${id(1)}`, data);
    return page;
  };

  it('adds one and tells every list', async () => {
    const { element, respond, press, harness } = await open();
    const told = vi.fn();
    TestBed.inject(Reactions).changed.subscribe(told);
    await press('Comentar');
    expect(element.textContent).toContain('Escribí tu comentario.');
    const area = element.querySelector('textarea')!;
    area.value = 'Coincido';
    area.dispatchEvent(new Event('input'));
    harness.detectChanges();
    await press('Comentar');
    await respond(`/api/reviews/${id(1)}/comments`, comment);
    expect(element.querySelector('#comments')?.textContent).toBe('1 comentario');
    expect(told).toHaveBeenCalledWith({ id: id(1), change: { commentCount: 1 } });
    expect(element.querySelector('textarea')!.value).toBe('');
  });

  it('deletes only after asking', async () => {
    const { element, respond, harness } = await open({ comments: [comment], commentCount: 1 });
    // In the time of whoever looks, so only the shape is known.
    expect(element.querySelector('app-comments time')?.textContent).toMatch(
      /^0[45]\/03\/2026 \d{2}:\d{2}$/,
    );
    element.querySelector<HTMLButtonElement>('[aria-label="Borrar tu comentario"]')!.click();
    TestBed.inject(Confirm).answer(true);
    await respond(`/api/comments/${id(9)}`, null, 204);
    harness.detectChanges();
    expect(element.textContent).not.toContain('Coincido');
  });

  it('a hidden review does not take comments nor likes', async () => {
    const { element } = await open({ isMine: true, hidden: true });
    expect(element.textContent).toContain('Reseña oculta. Solo vos la ves.');
    expect(element.querySelector('textarea')).toBeNull();
    expect(element.querySelector('app-reaction-bar')).toBeNull();
  });
});

it('asks before accepting every request at once', async () => {
  const { element, respond, http } = await openPage('/account');
  await respond('/api/blocks', { people: [] });
  const toggle = element.querySelector<HTMLInputElement>('input[role=switch]')!;
  toggle.click();
  // The navigation asks for them too.
  await vi.waitFor(() => {
    TestBed.tick();
    for (const request of http.match('/api/me/notices'))
      request.flush({ requests: 2, hidden: 0, reports: 0 });
    expect(TestBed.inject(Confirm).question()?.text[0]).toContain('las 2 solicitudes');
  });
  TestBed.inject(Confirm).answer(false);
  await vi.waitFor(() => expect(toggle.checked).toBe(false));
  http.expectNone('/api/me');
});

it('finds people next to the music, and alone', async () => {
  const { element, respond } = await openPage('/search?q=lola&kind=people');
  await respond('/api/users?q=lola', { people: [lola] });
  expect(element.querySelector('a[href="/profile/lola"]')).not.toBeNull();
  expect(element.textContent).not.toContain('Solo de este artista');
});

describe('dialogs of the whole app', () => {
  const setup = () => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
  };
  const settle = async (fixture: { detectChanges(): void }) => {
    await new Promise((resolve) => setTimeout(resolve));
    fixture.detectChanges();
  };

  it('closing with Escape is a no', async () => {
    setup();
    const fixture = TestBed.createComponent(ConfirmDialog);
    const confirm = TestBed.inject(Confirm);
    const element = fixture.nativeElement as HTMLElement;
    const ask = async () => {
      const answer = confirm.ask({ heading: '¿Seguro?', text: ['Mirá.'], action: 'Sí' });
      await settle(fixture);
      expect(element.querySelector('dialog')!.open).toBe(true);
      return { answer };
    };
    const first = await ask();
    [...element.querySelectorAll('button')].at(-1)!.click();
    expect(await first.answer).toBe(true);
    await settle(fixture);
    const second = await ask();
    element.querySelector('dialog')!.close();
    expect(await second.answer).toBe(false);
  });

  it('a report needs a reason, and says when there is one already', async () => {
    setup();
    const fixture = TestBed.createComponent(ReportDialog);
    const element = fixture.nativeElement as HTMLElement;
    const http = TestBed.inject(HttpTestingController);
    const reporting = TestBed.inject(Reporting);
    reporting.target.set({ kind: 'profile', id: 'lola', name: 'Lola' });
    await settle(fixture);
    expect(element.querySelector('h2')?.textContent).toBe('Denunciar el perfil de Lola');
    const send = async () => {
      [...element.querySelectorAll('button')].at(-1)!.click();
      await settle(fixture);
    };
    await send();
    expect(element.textContent).toContain('Elegí un motivo.');
    http.expectNone('/api/reports');
    const select = element.querySelector('select')!;
    select.value = 'impersonation';
    select.dispatchEvent(new Event('input'));
    select.dispatchEvent(new Event('change'));
    await send();
    const message = 'Ya lo denunciaste. Está en revisión.';
    http
      .expectOne('/api/reports')
      .flush({ error: 'already_reported', message }, { status: 409, statusText: 'x' });
    await settle(fixture);
    expect(element.textContent).toContain(message);
    await send();
    const request = http.expectOne('/api/reports');
    expect(request.request.body).toEqual({
      kind: 'profile',
      id: 'lola',
      reason: 'impersonation',
      details: '',
    });
    request.flush(null);
    await settle(fixture);
    expect(reporting.target()).toBeNull();
    expect(toast()).toBe('Denuncia enviada');
  });
});

it('deciding on a report needs a reason', async () => {
  TestBed.configureTestingModule({});
  const fixture = TestBed.createComponent(ReportCase);
  const resolve = vi.fn(async () => undefined);
  const report: AdminReport = {
    id: id(1),
    kind: 'comment',
    status: 'open',
    reason: 'spam',
    details: null,
    reporter: null,
    createdAt: '2026-03-04T12:00:00.000Z',
    resolution: null,
    resolvedAt: null,
    author: { username: 'lola', name: 'Lola', photo: null },
    text: 'Comprá acá',
    score: null,
    review: { author: 'Ana', title: 'Marea' },
  };
  fixture.componentRef.setInput('report', report);
  fixture.componentRef.setInput('resolve', resolve);
  fixture.detectChanges();
  const element = fixture.nativeElement as HTMLElement;
  expect(element.textContent).toContain('En la reseña de Ana sobre “Marea”');
  const press = async (text: string) => {
    [...element.querySelectorAll('button')]
      .find((button) => button.textContent.includes(text))!
      .click();
    await new Promise((done) => setTimeout(done));
    fixture.detectChanges();
  };
  await press('Desestimar');
  expect(element.textContent).toContain('Escribí por qué.');
  expect(resolve).not.toHaveBeenCalled();
  const input = element.querySelector('input')!;
  input.value = 'No es spam';
  input.dispatchEvent(new Event('input'));
  await press('Desestimar');
  expect(resolve).toHaveBeenCalledWith(id(1), { action: 'dismiss', resolution: 'No es spam' });
});
