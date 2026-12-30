import { TestBed } from '@angular/core/testing';
import type {
  AdminRelease,
  AdminReleases,
  AdminSummary,
  Duplicates,
  Platform,
} from '@vynlist/shared';
import { me } from './core/me.fixture';
import { openPage } from './features/page.fixture';
import { Confirm } from './shared/confirm';

const admin = { ...me, role: 'admin' as const };

// jsdom has neither of them.
beforeEach(() => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe = () => undefined;
      disconnect = () => undefined;
    },
  );
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  };
});
afterEach(() => vi.unstubAllGlobals());

const summary: AdminSummary = {
  days: 30,
  reviews: { now: 12, before: 9 },
  comments: { now: 2, before: 5 },
  people: { now: 3, before: 3 },
  accounts: 6,
  openReports: 0,
  activity: [
    { from: '2026-12-28', to: '2026-12-28', reviews: 4, people: 1 },
    { from: '2026-12-29', to: '2026-12-29', reviews: 7, people: 3 },
    { from: '2026-12-30', to: '2026-12-30', reviews: 1, people: 1 },
  ],
  scores: [0, 0, 0, 0, 1, 1, 3, 4, 2, 1],
  genres: [
    { name: 'rock', reviews: 8 },
    { name: null, reviews: 4 },
  ],
  top: [{ publicId: 'a'.repeat(22), title: 'Marea Baja', artist: 'Costa', reviews: 3, average: 8 }],
};

describe('summary', () => {
  it('compares each total, and every chart is read with the arrows and in its table', async () => {
    const { element, harness, press, respond } = await openPage('/admin', true, admin);
    await respond('/api/admin/summary?days=30', summary);
    const figures = element.querySelector('dl')!.textContent.replace(/\s+/g, ' ');
    expect(figures).toContain('3 más que en los 30 días previos');
    expect(figures).toContain('3 menos que en los 30 días previos');
    expect(figures).toContain('Igual que en los 30 días previos');
    expect(figures).toContain('3 de 6');
    expect(element.textContent).toContain('Sin género');
    expect(element.textContent).toContain('8.0');

    const [chart] = element.querySelectorAll<HTMLElement>('[role=slider]');
    const read = (key: string) => {
      chart!.dispatchEvent(new KeyboardEvent('keydown', { key }));
      harness.detectChanges();
      return chart!.getAttribute('aria-valuetext');
    };
    expect(read('ArrowLeft')).toMatch(/^29 dic\w*: 7 reseñas$/);
    expect(element.querySelector('.tip')?.textContent).toContain('7 reseñas');
    expect(read('End')).toMatch(/: 1 reseña$/);
    // It does not go around.
    expect(read('ArrowRight')).toMatch(/^30 /);
    expect(read('Home')).toMatch(/^28 .*: 4 reseñas$/);
    const cells = [...element.querySelector('app-chart table')!.querySelectorAll('td')];
    expect(cells.map((cell) => cell.textContent.trim())).toEqual(['4', '7', '1']);

    await press('7 días');
    // What there was stays until the answer arrives.
    expect(element.textContent).toContain('Marea Baja');
    await respond('/api/admin/summary?days=7', { ...summary, days: 7, top: [], genres: [] });
    expect(element.textContent).toContain('Nadie reseñó un disco en este período');
    expect(element.textContent).toContain('3 más que en los 7 días previos');
  });
});

const release = (id: number, missing: AdminRelease['missing'] = []): AdminRelease => ({
  id: `0198c0de-0000-7000-8000-00000000000${id}`,
  publicId: String(id).repeat(22),
  title: `Disco ${id}`,
  artist: 'Costa',
  kind: 'album',
  year: 2020,
  genres: [],
  reviews: id,
  missing,
});
const page = (releases: AdminRelease[], nextOffset: number | null): AdminReleases => ({
  counts: { all: 40, genre: 2, cover: 1, musicbrainz: 0 },
  releases,
  nextOffset,
});
const song = (id: string, durationMs: number | null) => ({
  id,
  title: 'Marea',
  artist: 'Costa',
  releases: ['Marea Baja'],
  durationMs,
});

it('filters the records by what they lack, and solves the repeated songs', async () => {
  const { element, http, press, respond } = await openPage('/admin/resources', true, admin);
  const pair = { keep: song('one', 180_000), remove: song('two', null) };
  const found: Duplicates = { total: 1, duplicates: [pair] };
  await respond('/api/admin/resources/duplicates', found);
  await respond('/api/admin/resources/releases?q=&offset=0', page([release(1)], 30));
  expect(element.textContent).toContain('Todos (40)');
  await press('Sin género (2)');
  await respond(
    '/api/admin/resources/releases?q=&missing=genre&offset=0',
    page([release(2, ['genre'])], null),
  );
  expect(element.querySelector('table')?.textContent).toContain('Disco 2');
  expect(element.querySelector('table')?.textContent).not.toContain('Disco 1');

  expect(element.textContent).toContain('1 posible duplicado');
  expect(element.textContent).toContain('falta la duración');
  await press('Unir canciones');
  TestBed.inject(Confirm).answer(false);
  await new Promise((resolve) => setTimeout(resolve));
  http.expectNone('/api/admin/resources/recordings/merge');

  await press('Son distintas');
  const request = http.expectOne('/api/admin/resources/recordings/distinct');
  expect(request.request.body).toEqual({ one: 'one', other: 'two' });
  request.flush(null);
  await respond('/api/admin/resources/duplicates', { total: 0, duplicates: [] });
  expect(element.textContent).not.toContain('posible duplicado');
});

it('says the state of each service with words', async () => {
  const { element, respond } = await openPage('/admin/platform', true, admin);
  const at = new Date().toISOString();
  const platform: Platform = {
    services: [
      { service: 'worker', state: 'ok', at, status: null },
      { service: 'spotify', state: 'failing', at, status: 403 },
      { service: 'resend', state: 'unknown', at: null, status: null },
      { service: 'backup', state: 'failing', at, status: null },
    ],
    failedJobs: 2,
  };
  await respond('/api/admin/platform', platform);
  const rows = [...element.querySelectorAll('app-services li')].map((row) =>
    row.textContent.replace(/\s+/g, ' ').trim(),
  );
  expect(rows[0]).toMatch(/Worker.*2 tareas fallaron.*Funciona/);
  expect(rows[1]).toMatch(/Spotify.*error 403.*Con problemas/);
  expect(rows[2]).toMatch(/Resend.*Sin datos/);
  expect(rows[3]).toMatch(/Último respaldo.*Atrasado/);
});

describe('own data', () => {
  it('deletes the account only with the password', async () => {
    const { element, harness, http, press, respond } = await openPage('/account');
    const inDialog = async (text: string) => {
      [...element.querySelectorAll<HTMLButtonElement>('dialog[open] button')]
        .find((button) => button.textContent.trim() === text)!
        .click();
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
    };
    await press('Eliminar mi cuenta');
    await inDialog('Eliminar mi cuenta');
    expect(element.querySelector('dialog[open]')?.textContent).toContain('Escribí tu contraseña.');
    http.expectNone('/api/me');

    const input = element.querySelector<HTMLInputElement>('dialog[open] input[type=password]')!;
    input.value = 'no es esta';
    input.dispatchEvent(new Event('input'));
    await inDialog('Eliminar mi cuenta');
    await respond(
      '/api/me',
      {
        error: 'wrong_password',
        message: 'x',
        details: [{ field: 'password', message: 'No es tu contraseña actual.' }],
      },
      400,
    );
    expect(element.querySelector('dialog[open]')?.textContent).toContain(
      'No es tu contraseña actual.',
    );
    await inDialog('Conservar la cuenta');
    expect(element.querySelector('dialog[open]')).toBeNull();
    // It does not stay in the page.
    expect(input.value).toBe('');
  });

  it('is not for the administrator, who can still download', async () => {
    const { element } = await openPage('/account', true, admin);
    const data = element.querySelector('app-own-data')!;
    expect(data.textContent).toContain('Descargar mis datos');
    expect(data.querySelector('section')!.textContent).not.toContain('Eliminar mi cuenta');
  });
});
