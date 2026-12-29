import { TestBed } from '@angular/core/testing';
import type { Recommendation, Recommendations } from '@vynlist/shared';
import { Connection } from '../../core/connection';
import { Sync } from '../../core/sync';
import { openPage, stubScreen } from '../page.fixture';

const URL = '/api/recommendations';
const items: Recommendation[] = [
  {
    kind: 'artist',
    id: 'vera',
    title: 'Vera',
    artists: [],
    year: null,
    cover: 'https://i.scdn.co/image/vera',
    reason: { type: 'similar', artist: 'Costa' },
  },
  {
    kind: 'release',
    id: 'marea',
    title: 'Marea',
    artists: ['Costa'],
    year: 2020,
    cover: null,
    reason: { type: 'more_from', artist: 'Costa' },
  },
  {
    kind: 'release',
    id: 'sal',
    title: 'Sal',
    artists: ['Orilla'],
    year: null,
    cover: null,
    reason: { type: 'genre', genre: 'indie rock' },
  },
];
const locked: Recommendations = {
  status: 'locked',
  rated: 3,
  group: [
    {
      id: 'viento',
      title: 'Viento',
      artists: ['Duna'],
      year: 1999,
      cover: null,
      score: 9,
      count: 1,
    },
    { id: 'otro', title: null, artists: [], year: null, cover: null, score: 8.25, count: 2 },
  ],
};

beforeEach(() => stubScreen(false));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function openHome(answer: Recommendations) {
  const page = await openPage('/');
  await page.respond(URL, answer);
  const rows = () =>
    [...page.element.querySelectorAll('app-recommendations li')].map((row) =>
      [...row.querySelectorAll('b, small, small + span')].map((part) => part.textContent).join(' '),
    );
  return { ...page, rows };
}

it('says how many scores are missing, and what the group likes', async () => {
  const { element, rows } = await openHome(locked);
  expect(element.textContent).toContain('Te faltan 2 puntajes para recibir recomendaciones');
  expect(element.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow')).toBe('3');
  expect(element.textContent).toContain('Lo mejor puntuado del grupo');
  expect(element.textContent).not.toContain('Para escuchar');
  expect(rows()).toEqual([
    'Viento Duna, 1999 Promedio 9.0, 1 reseña',
    'Disco sin título  Promedio 8.3, 2 reseñas',
  ]);
});

it('counts the scores that wait for a connection', async () => {
  const { element, harness } = await openHome(locked);
  const waiting = (id: string, kind = 'recording') => ({
    id,
    kind,
    score: 8,
    base: { score: null },
  });
  const { changes } = TestBed.inject(Sync);
  changes.set([waiting('a'), waiting('marea', 'release')] as never);
  harness.detectChanges();
  expect(element.textContent).toContain('Te falta 1 puntaje para');
  changes.set([waiting('a'), waiting('b')] as never);
  harness.detectChanges();
  expect(element.querySelector('[role=progressbar]')).toBeNull();
  expect(element.textContent).toContain('Estamos preparando tus recomendaciones');
});

it('shows each one with its reason, its page and the credits', async () => {
  const { element, rows } = await openHome({ status: 'ready', items });
  expect(rows()).toEqual([
    'Vera Artista Similar a Costa',
    'Marea Costa, 2020 Más de Costa, que te gusta',
    'Sal Orilla Del género indie rock',
  ]);
  const links = [...element.querySelectorAll('app-recommendations a')].map((a) =>
    a.getAttribute('href'),
  );
  expect(links).toEqual([
    '/artist/vera',
    '/release/marea',
    '/release/sal',
    'https://listenbrainz.org/',
    'https://musicbrainz.org/',
  ]);
  expect(element.querySelector('app-recommendations img[alt=Spotify]')).not.toBeNull();
});

it('takes out what has a score that the server does not know yet', async () => {
  const { harness, rows } = await openHome({ status: 'ready', items });
  const change = { score: 8, base: { score: null } };
  TestBed.inject(Sync).changes.set([
    { ...change, kind: 'artist', id: 'vera' },
    { ...change, kind: 'recording', id: 't1', release: 'marea' },
    // Only a comment.
    { ...change, kind: 'recording', id: 't2', release: 'sal', score: null },
  ] as never);
  harness.detectChanges();
  expect(rows()).toEqual(['Sal Orilla Del género indie rock']);
});

it('asks again while the worker prepares the first list', async () => {
  const page = await openPage('/');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const answer = async (body: Recommendations) => {
    page.http.expectOne(URL).flush(body);
    await vi.advanceTimersByTimeAsync(0);
    page.harness.detectChanges();
  };
  page.harness.detectChanges();
  await answer({ status: 'preparing', rated: 5, group: [] });
  expect(page.element.textContent).toContain('Estamos preparando tus recomendaciones');
  page.http.expectNone(URL);
  await vi.advanceTimersByTimeAsync(10_000);
  page.harness.detectChanges();
  await answer({ status: 'ready', items });
  expect(page.element.textContent).toContain('Para escuchar');
  await vi.advanceTimersByTimeAsync(60_000);
  page.http.expectNone(URL);
});

it('lets the person try again after an error', async () => {
  const page = await openPage('/');
  await page.respond(URL, { error: 'internal' }, 500);
  expect(page.element.textContent).toContain('No pudimos cargar tus recomendaciones');
  await page.press('Reintentar');
  await page.respond(URL, { status: 'ready', items });
  expect(page.element.textContent).toContain('Para escuchar');
});

it('says nothing without a connection nor a copy', async () => {
  const page = await openPage('/');
  TestBed.inject(Connection).state.set('offline');
  await page.respond(URL, null, 503);
  expect(page.element.querySelector('app-recommendations')?.textContent?.trim()).toBe('');
});
