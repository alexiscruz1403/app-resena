import type {
  OwnArtist,
  OwnRelease,
  OwnSong,
  Release,
  ReviewPage,
  Sync,
  SyncResult,
} from '@vinlist/shared';
import type { HttpRequest } from '@angular/common/http';
import { Router } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { Connection } from '../../core/connection';
import { Sync as SyncQueue } from '../../core/sync';
import { openPage, stubScreen } from '../page.fixture';

const REVIEW = '0190a1b2-0000-7000-8000-000000000001';
const release: Release = {
  id: 'marea',
  title: 'Marea',
  artists: [{ id: 'costa', name: 'Costa' }],
  kind: 'album',
  year: 2020,
  trackCount: 3,
  cover: null,
  spotify: 'ok',
  genres: [],
  tracks: ['Orilla', 'Sal', 'Viento'].map((title, i) => ({
    disc: 1,
    position: i + 1,
    title,
    durationMs: 61_000,
  })),
  player: null,
  savable: true,
};
const song = (position: number, extra: Partial<OwnSong> = {}): OwnSong => ({
  disc: 1,
  position,
  trackId: `t${position}`,
  id: null,
  version: 0,
  score: null,
  body: null,
  alsoIn: [],
  ...extra,
});
const own = (songs: OwnSong[], extra: Partial<OwnRelease> = {}): OwnRelease => ({
  id: null,
  version: 0,
  score: null,
  body: null,
  rated: songs.filter((s) => s.score !== null).length,
  total: songs.length,
  songs,
  ...extra,
});
const EMPTY = own([song(1), song(2), song(3)]);
const rated = (score: number, version = 1) => song(1, { id: REVIEW, version, score });
type Answer = SyncResult extends infer R ? (R extends SyncResult ? Omit<R, 'opId'> : never) : never;
const answer = (state: OwnRelease, version = 1): Answer => ({
  status: 'applied',
  version,
  release: state,
  artist: null,
});
const conflict = (
  current: Pick<OwnSong, 'version' | 'score' | 'body'>,
  sent: Pick<OwnSong, 'score' | 'body'>,
): Answer => ({
  status: 'conflict',
  current: { id: REVIEW, ...current },
  changedAt: '2026-03-04T12:00:00.000Z',
  sent,
  releases: [{ title: 'Marea', current: 9, sent: 6 }],
});

beforeEach(() => stubScreen(true));
let leave: (() => void) | undefined;
afterEach(async () => {
  // Leaving with something unsaved sends it, which needs the app to be there.
  leave?.();
  leave = undefined;
  await new Promise((resolve) => setTimeout(resolve));
  vi.unstubAllGlobals();
});

const isSync = (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === '/api/sync';

async function openRelease(state = EMPTY, path = '/release/marea') {
  const page = await openPage(path);
  await page.respond('/api/resources/release/marea', release);
  await page.respond('/api/reviews/release/marea', state);
  const { element, harness, http } = page;
  leave = () => harness.fixture.destroy();
  const settle = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    harness.detectChanges();
  };
  return {
    ...page,
    settle,
    card: () => element.querySelector('app-rating-card')!,
    score: () => element.querySelector('app-rating-card output')?.textContent?.trim(),
    move: (tenths: number) => {
      const range = element.querySelector<HTMLInputElement>('input[type=range]')!;
      range.value = `${tenths}`;
      range.dispatchEvent(new Event('input'));
      harness.detectChanges();
    },
    write: (selector: string, text: string) => {
      const area = element.querySelector<HTMLTextAreaElement>(selector)!;
      area.value = text;
      area.dispatchEvent(new Event('input'));
      harness.detectChanges();
    },
    saving: async () => {
      const request = await vi.waitFor(() => http.expectOne(isSync));
      const [change] = (request.request.body as Sync).changes;
      return {
        body: change!,
        flush: async (result: Answer | null, status = 200) => {
          if (result) {
            const results = [{ ...result, opId: change!.opId }];
            request.flush({ results, saved: [] }, { status, statusText: 'x' });
          } else request.error(new ProgressEvent('error'));
          // It goes through the database too.
          await new Promise((resolve) => setTimeout(resolve, 50));
          await settle();
        },
      };
    },
    toast: () => element.ownerDocument.querySelector('app-toasts')?.textContent ?? '',
  };
}

describe('rating a song', () => {
  it('saves it, shows the new average and goes on with the next one', async () => {
    const page = await openRelease();
    expect(page.element.textContent).toContain('Sin puntuar');
    expect(page.card().querySelector('h2')?.textContent).toContain('Orilla');
    expect(page.score()).toBe('–');
    page.move(83);
    expect(page.score()).toBe('8.3');
    await page.press('Guardar y seguir');
    const saving = await page.saving();
    expect(saving.body).toMatchObject({
      type: 'save',
      kind: 'recording',
      id: 't1',
      version: 0,
      score: 8.3,
      body: null,
      release: 'marea',
    });
    await saving.flush(answer(own([rated(8.3), song(2), song(3)], { score: 8.3 })));

    expect(page.element.querySelector('app-my-score')?.textContent).toContain('8.3');
    expect(page.element.textContent).toContain('1 de 3 canciones, parcial');
    // The next one, and not the one after it.
    expect(page.card().querySelector('h2')?.textContent).toContain('Sal');
    expect(page.score()).toBe('–');
    // Saved once.
    page.http.expectNone(isSync);
  });

  it('asks for a score when nothing was changed', async () => {
    const page = await openRelease();
    await page.press('Guardar y seguir');
    expect(page.card().textContent).toContain('Mové el dial para elegir un puntaje.');
    page.http.expectNone(isSync);
  });

  it('moves a tenth at a time, without leaving the scale', async () => {
    const page = await openRelease(own([rated(9.9), song(2), song(3)]));
    page.element.querySelectorAll<HTMLButtonElement>('button.song')[0]!.click();
    page.harness.detectChanges();
    const up = page.element.querySelector<HTMLButtonElement>('[aria-label="Subir 0.1"]')!;
    for (let i = 0; i < 3; i++) up.click();
    page.harness.detectChanges();
    expect(page.score()).toBe('10.0');
  });

  it('saves what was changed before going to another song', async () => {
    const page = await openRelease();
    page.move(60);
    page.element.querySelectorAll<HTMLButtonElement>('button.song')[2]!.click();
    page.harness.detectChanges();
    expect(page.card().querySelector('h2')?.textContent).toContain('Viento');
    expect(page.score()).toBe('–');
    const saving = await page.saving();
    expect(saving.body).toMatchObject({ score: 6 });
    await saving.flush(answer(own([rated(6), song(2), song(3)])));
    expect(page.element.querySelectorAll('button.song')[0]!.textContent).toContain('6.0');
  });

  it('stays in the device when it can not be sent, and the page goes on', async () => {
    const page = await openRelease();
    page.move(60);
    page.write('app-rating-card textarea', 'Temazo');
    await page.press('Guardar y seguir');
    const first = await page.saving();
    await first.flush(null);
    expect(page.card().querySelector('h2')?.textContent).toContain('Sal');
    expect(page.element.querySelectorAll('button.song')[0]!.textContent).toContain('6.0');
    expect(page.element.querySelector('app-my-score')?.textContent).toContain('6.0');
    // The same change, with the same id: the server may have it.
    void TestBed.inject(SyncQueue).send();
    expect((await page.saving()).body).toEqual(first.body);
  });

  it('keeps the draft of a song that was not accepted on the way out', async () => {
    const page = await openRelease();
    const songs = () => page.element.querySelectorAll<HTMLButtonElement>('button.song');
    page.move(60);
    songs()[1]!.click();
    page.harness.detectChanges();
    await (
      await page.saving()
    ).flush({ status: 'rejected', error: 'not_found', message: 'Ya no existe.' });
    songs()[0]!.click();
    page.harness.detectChanges();
    expect(page.score()).toBe('6.0');
  });

  it('lets the person choose when another device changed it', async () => {
    const page = await openRelease();
    page.move(60);
    await page.press('Guardar y seguir');
    await (
      await page.saving()
    ).flush(conflict({ version: 4, score: 9, body: 'Otra' }, { score: 6, body: null }));
    const choice = page.element.querySelector('app-conflict')!;
    expect(choice.textContent).toContain('6.0');
    expect(choice.textContent).toContain('9.0');
    choice.querySelector('button')!.click();
    const again = await page.saving();
    expect(again.body).toMatchObject({ version: 4, score: 6 });
    await again.flush(answer(own([rated(6, 5), song(2), song(3)]), 5));
    expect(page.element.querySelector('app-conflict')).toBeNull();
  });

  it('is deleted by holding the button, and the comment stays', async () => {
    const first = { ...rated(8), body: 'Temazo' };
    const page = await openRelease(own([first, song(2, { score: 5 }), song(3, { score: 5 })]));
    expect(page.score()).toBe('8.0');
    const button = page.element.querySelector<HTMLButtonElement>('button[appHold]')!;
    // A click with a pointer is not enough. The one of a screen reader is.
    button.dispatchEvent(new MouseEvent('click', { detail: 1 }));
    page.http.expectNone(isSync);
    button.click();
    const saving = await page.saving();
    expect(saving.body).toMatchObject({ version: 1, score: null, body: 'Temazo' });
  });

  it('opens a sheet on a phone, and comes from the review with its song', async () => {
    stubScreen(false);
    const open = vi.fn(function (this: HTMLDialogElement) {
      this.open = true;
    });
    HTMLDialogElement.prototype.showModal = open;
    HTMLDialogElement.prototype.close = function () {
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
    const page = await openRelease(EMPTY, '/release/marea?song=t2');
    await page.settle();
    expect(open).toHaveBeenCalled();
    expect(page.card().querySelector('h2')?.textContent).toContain('Sal');
    expect(TestBed.inject(Router).url).toBe('/release/marea');
  });
});

describe('the text of a record', () => {
  it('is saved again by itself when only the average changed', async () => {
    const page = await openRelease(own([rated(8), song(2)], { id: REVIEW, version: 1, score: 8 }));
    page.write('#release-text', 'Enorme');
    await page.press('Guardar reseña');
    await (
      await page.saving()
    ).flush(conflict({ version: 3, score: 9, body: null }, { score: null, body: 'Enorme' }));
    const again = await page.saving();
    expect(again.body).toMatchObject({ version: 3, score: null, body: 'Enorme' });
    expect(page.element.querySelector('app-conflict')).toBeNull();
  });

  it('is not touched while a song is rated', async () => {
    const page = await openRelease();
    page.write('#release-text', 'A medias');
    page.move(70);
    await page.press('Guardar y seguir');
    await (
      await page.saving()
    ).flush(answer(own([rated(7), song(2), song(3)], { id: REVIEW, version: 1, score: 7 })));
    const text = page.element.querySelector<HTMLTextAreaElement>('#release-text')!;
    expect(text.value).toBe('A medias');

    // Nor when the connection is back, and everything loads again.
    TestBed.inject(Connection).back.next();
    await page.respond('/api/resources/release/marea', { ...release });
    expect(text.value).toBe('A medias');
  });
});

it('shows the record without the own scores when they fail', async () => {
  const page = await openPage('/release/marea');
  await page.respond('/api/resources/release/marea', release);
  await page.respond('/api/reviews/release/marea', {}, 500);
  expect(page.element.textContent).toContain('Orilla');
  expect(page.element.textContent).toContain('No pudimos cargar tus puntajes.');
  expect(page.element.querySelector('app-rating-card')).toBeNull();
});

it('rates an artist apart from the songs', async () => {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  const page = await openPage('/artist/costa');
  await page.respond('/api/resources/artist/costa', {
    spotify: 'ok',
    id: 'costa',
    name: 'Costa',
    image: null,
    genres: [],
    player: null,
  });
  await page.respond('/api/reviews/artist/costa', {
    id: REVIEW,
    version: 1,
    score: 9.5,
    body: null,
    songs: { average: 6.55, count: 2 },
  } satisfies OwnArtist);
  const text = page.element.querySelector('header')!.textContent!;
  expect(text).toContain('9.5');
  expect(text).toContain('6.6');
  expect(text).toContain('Promedio de tus 2 canciones');
});

describe('review page', () => {
  const review: ReviewPage = {
    id: REVIEW,
    kind: 'recording',
    score: 8,
    body: 'Temazo',
    version: 2,
    date: '2026-03-04T12:00:00.000Z',
    hidden: false,
    likes: 0,
    liked: false,
    commentCount: 0,
    comments: [],
    tracks: null,
    songs: null,
    author: { username: 'ana', name: 'Ana', photo: null },
    isMine: true,
    resource: {
      id: 't1',
      title: 'Orilla',
      artists: ['Costa'],
      release: { id: 'marea', title: 'Marea', kind: 'album' },
      year: 2020,
      genres: ['rock'],
      cover: null,
      fromSpotify: true,
    },
  };
  const open = async (data: ReviewPage) => {
    const page = await openPage(`/review/${REVIEW}`);
    await page.respond(`/api/reviews/${REVIEW}`, data);
    return page;
  };

  it('has everything that is known', async () => {
    const { element } = await open(review);
    for (const text of ['Orilla', 'Costa', 'Marea', '2020', 'rock', 'Ana', '8.0', 'Temazo']) {
      expect(element.textContent).toContain(text);
    }
    expect(element.textContent).toContain('4 de marzo de 2026');
    expect(element.querySelector('a[href="/release/marea?song=t1"]')).not.toBeNull();
    expect(element.textContent).toContain('Borrar');
  });

  it('says when it is partial, and only the author can change it', async () => {
    const { element } = await open({
      ...review,
      kind: 'release',
      isMine: false,
      tracks: { rated: 6, total: 12 },
      resource: { ...review.resource, id: 'marea', title: 'Marea' },
    });
    expect(element.textContent).toContain('Puntuó 6 de 12 canciones, puntaje parcial');
    expect(element.textContent).not.toContain('Borrar');
    expect(element.textContent).not.toContain('Editar');
  });

  it('shows the songs of a record', async () => {
    const song = { disc: 1, position: 1, id: null, title: 'Orilla', score: 8.5, body: 'Abre bien' };
    const ofRelease: ReviewPage = {
      ...review,
      kind: 'release',
      tracks: { rated: 1, total: 2 },
      songs: [song, { disc: 1, position: 2, id: null, title: null, score: null, body: null }],
    };
    const { element } = await open(ofRelease);
    expect(element.querySelector('details')!.open).toBe(false);
    const rows = [...element.querySelectorAll('details li')].map((row) => row.textContent);
    expect(rows).toHaveLength(2);
    for (const text of ['Orilla', '8.5', 'Abre bien']) expect(rows[0]).toContain(text);
    expect(rows[1]).toContain('Canción 2');
    expect(rows[1]).toContain('Sin puntuar');
  });

  it('does not repeat the only song of a single', async () => {
    const song = { disc: 1, position: 1, id: null, title: 'Orilla', score: 8, body: null };
    const { element } = await open({
      ...review,
      kind: 'release',
      tracks: { rated: 1, total: 1 },
      songs: [song],
    });
    expect(element.querySelector('details')).toBeNull();
  });

  it('does not say why one is not available', async () => {
    const page = await openPage(`/review/${REVIEW}`);
    await page.respond(`/api/reviews/${REVIEW}`, {}, 404);
    expect(page.element.textContent).toContain('Esta reseña no está disponible');
  });
});
