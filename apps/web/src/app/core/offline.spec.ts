import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Bundle, Me, Offline, Sync as SyncRequest, SyncResult } from '@vinlist/shared';
import { firstValueFrom } from 'rxjs';
import { Confirm } from '../shared/confirm';
import type { Base, Content, Target } from './changes';
import { Connection } from './connection';
import { Copies, copiesInterceptor } from './copies';
import { LocalDb } from './local-db';
import { me } from './me.fixture';
import { Saved } from './saved';
import { Session, sessionInterceptor } from './session';
import { SignOut } from './sign-out';
import { Sync } from './sync';

const SONG: Target = { kind: 'recording', id: 't1', name: 'Orilla', release: 'marea' };
const NOTHING: Base = { version: 0, score: null, body: null };
const scored = (score: number, body: string | null = null): Content => ({ score, body });
type Answer = SyncResult extends infer R ? (R extends SyncResult ? Omit<R, 'opId'> : never) : never;
const applied = (version: number): Answer => ({
  status: 'applied',
  version,
  release: null,
  artist: null,
});
const conflict = (version: number, current: Content, sent: Content): Answer => ({
  status: 'conflict',
  current: { id: null, version, ...current },
  changedAt: '2026-03-04T12:00:00.000Z',
  sent,
  releases: [],
});

/** The app opened again. What is in the device is still there, unless it is a new one. */
async function openApp(person: Me | null = me, fresh = true) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withInterceptors([sessionInterceptor, copiesInterceptor])),
      provideHttpClientTesting(),
      provideRouter([{ path: '**', children: [] }]),
    ],
  });
  const db = await TestBed.inject(LocalDb).open();
  if (fresh) {
    localStorage.clear();
    await db.forget();
    await db.copies.clear();
  }
  const http = TestBed.inject(HttpTestingController);
  const sync = TestBed.inject(Sync);
  const session = TestBed.inject(Session);
  const next = (url: string) =>
    vi.waitFor(() => {
      TestBed.tick();
      return http.expectOne(url);
    });
  const enter = async (who: Me | null) => {
    (await next('/api/auth/session')).flush({ me: who });
    if (who) await vi.waitFor(() => (TestBed.tick(), expect(sync.owner()).toBe(who.username)));
  };
  const answer = async (...results: Answer[]) => {
    const request = await next('/api/sync');
    const { changes } = request.request.body as SyncRequest;
    request.flush({
      results: changes.map(({ opId }, i) => ({ ...results[i]!, opId })),
      saved: [],
    });
    return changes;
  };
  const lose = async () => (await next('/api/sync')).error(new ProgressEvent('error'));
  if (person) await enter(person);
  return { db, http, sync, session, next, enter, answer, lose };
}

describe('the queue of changes', () => {
  it('keeps a change without a connection, also after opening the app again', async () => {
    const first = await openApp();
    const saving = first.sync.save(SONG, NOTHING, scored(8));
    await first.lose();
    expect(await saving).toEqual({ status: 'pending' });
    expect(TestBed.inject(Connection).online()).toBe(false);

    const { sync, answer } = await openApp(me, false);
    expect(sync.waiting()).toHaveLength(1);
    const sending = sync.send();
    const [sent] = await answer(applied(1));
    expect(sent).toMatchObject({ type: 'save', id: 't1', version: 0, score: 8, release: 'marea' });
    await sending;
    expect(sync.changes()).toEqual([]);
  });

  it('sends only the last one of what was never sent, from the same version', async () => {
    const { sync, answer } = await openApp();
    TestBed.inject(Connection).state.set('offline');
    await sync.save(SONG, { ...NOTHING, version: 3 }, scored(8));
    await sync.save(SONG, { ...scored(8), version: 3 }, scored(9, 'Temazo'));
    expect(sync.changes()).toHaveLength(1);
    TestBed.inject(Connection).state.set('online');
    const sending = sync.send();
    expect(await answer(applied(4))).toMatchObject([{ version: 3, score: 9, body: 'Temazo' }]);
    await sending;
  });

  it('forgets a change that was undone before sending it', async () => {
    const { sync } = await openApp();
    TestBed.inject(Connection).state.set('offline');
    await sync.save(SONG, NOTHING, scored(8));
    await sync.save(SONG, NOTHING, NOTHING);
    expect(sync.changes()).toEqual([]);
  });

  it('puts the next one after a change that the server may have', async () => {
    const { sync, answer, lose } = await openApp();
    const first = sync.save(SONG, NOTHING, scored(8));
    await lose();
    await first;
    await sync.save(SONG, NOTHING, scored(6));
    expect(sync.changes()).toHaveLength(2);

    TestBed.inject(Connection).state.set('online');
    const sending = sync.send();
    expect(await answer(applied(1))).toMatchObject([{ score: 8, version: 0 }]);
    expect(await answer(applied(2))).toMatchObject([{ score: 6, version: 1 }]);
    await sending;
    expect(sync.changes()).toEqual([]);
  });

  it('does not stop the others for one that is not accepted, and keeps it', async () => {
    const { sync, answer, db } = await openApp();
    TestBed.inject(Connection).state.set('offline');
    await sync.save(SONG, NOTHING, scored(8));
    await sync.save({ ...SONG, id: 't2', name: 'Sal' }, NOTHING, scored(7));
    TestBed.inject(Connection).state.set('online');
    const sending = sync.send();
    await answer({ status: 'rejected', error: 'not_found', message: 'Ya no existe.' }, applied(1));
    await sending;
    expect(sync.rejected()).toMatchObject([{ id: 't1', problem: 'Ya no existe.' }]);
    expect(await db.changes.count()).toBe(1);

    await sync.discard(sync.rejected()[0]!);
    expect(sync.changes()).toEqual([]);
  });

  it('asks only when the other device changed what this one did', async () => {
    const { sync, answer } = await openApp();
    const base = { ...scored(5), version: 1 };
    const saving = sync.save(SONG, base, scored(8));
    // Something else moved the version.
    await answer(conflict(2, scored(5), scored(8)));
    expect(await answer(conflict(3, scored(9, 'Otra'), scored(8, null)))).toMatchObject([
      { version: 2, score: 8 },
    ]);
    expect(await saving).toEqual({ status: 'conflict' });
    expect(sync.conflictOf(SONG)).toBeDefined();
    // Nothing else is sent until the person chooses.
    expect(await sync.save(SONG, base, scored(1))).toEqual({ status: 'conflict' });

    const choosing = sync.choose(sync.conflicts()[0]!, true, false);
    expect(await answer(applied(4))).toMatchObject([{ version: 3, score: 8 }]);
    expect(await choosing).toEqual({ status: 'saved', version: 4 });
    expect(sync.changes()).toEqual([]);
  });

  it('keeps both comments, or goes with the other device', async () => {
    const { sync, answer } = await openApp();
    const collide = async () => {
      const saving = sync.save(SONG, NOTHING, scored(8, 'Acá'));
      await answer(conflict(3, scored(9, 'Allá'), scored(8, 'Acá')));
      await saving;
      return sync.conflicts()[0]!;
    };
    const both = sync.choose(await collide(), false, true);
    expect(await answer(applied(4))).toMatchObject([{ score: 9, body: 'Allá\n\nAcá' }]);
    await both;

    const dropped: Target[] = [];
    sync.dropped.subscribe((target) => dropped.push(target));
    expect(await sync.choose(await collide(), false, false)).toMatchObject({ version: 3 });
    expect(sync.changes()).toEqual([]);
    expect(dropped).toHaveLength(1);
  });
});

describe('whose device it is', () => {
  const beto: Me = { ...me, username: 'beto' };
  async function leavePending() {
    const { sync } = await openApp();
    TestBed.inject(Connection).state.set('offline');
    await sync.save(SONG, NOTHING, scored(8));
  }

  it('keeps the changes when the session ends, and gives them to the same person', async () => {
    await leavePending();
    const closed = await openApp(null, false);
    await closed.enter(null);
    await vi.waitFor(async () => {
      const copy = await closed.db.copies.where({ url: '/api/auth/session' }).first();
      expect(copy?.body).toEqual({ me: null });
    });
    expect(closed.sync.changes()).toEqual([]);
    const { sync } = await openApp(me, false);
    expect(sync.waiting()).toHaveLength(1);
  });

  it('asks before losing the changes of another account', async () => {
    await leavePending();
    const { sync, next, db } = await openApp(null, false);
    const confirm = TestBed.inject(Confirm);
    (await next('/api/auth/session')).flush({ me: beto });
    await vi.waitFor(() => (TestBed.tick(), expect(confirm.question()).not.toBeNull()));
    expect(confirm.question()!.text.join(' ')).toContain('@ana');
    confirm.answer(false);
    (await next('/api/auth/sign-out')).flush(null);
    expect(await db.changes.count()).toBe(1);
    expect(sync.owner()).toBeNull();
  });

  it('says how many are lost when leaving without a connection, and tells the server later', async () => {
    await leavePending();
    const confirm = TestBed.inject(Confirm);
    const db = await TestBed.inject(LocalDb).open();
    const leaving = TestBed.inject(SignOut).ask();
    expect(confirm.question()).toMatchObject({ heading: 'Hay cambios sin enviar', danger: true });
    confirm.answer(true);
    expect(await leaving).toBe(true);
    expect(await db.changes.count()).toBe(0);

    // Before anything else is asked with the session that was left.
    const http = TestBed.inject(HttpTestingController);
    const asked = firstValueFrom(TestBed.inject(HttpClient).get('/api/feed'));
    const out = await vi.waitFor(() => http.expectOne('/api/auth/sign-out'));
    http.expectNone('/api/feed');
    out.flush(null);
    (await vi.waitFor(() => http.expectOne('/api/feed'))).flush({});
    await asked;
  });

  it('sends what is pending before leaving', async () => {
    const { sync, answer, next } = await openApp();
    TestBed.inject(Connection).state.set('offline');
    await sync.save(SONG, NOTHING, scored(8));
    TestBed.inject(Connection).state.set('online');
    const confirm = TestBed.inject(Confirm);
    const leaving = TestBed.inject(SignOut).ask();
    expect(confirm.question()!.action).toBe('Sincronizar y salir');
    confirm.answer(true);
    await answer(applied(1));
    (await next('/api/auth/sign-out')).flush(null);
    expect(await leaving).toBe(true);
  });
});

describe('copies', () => {
  const get = (url: string) => firstValueFrom(TestBed.inject(HttpClient).get(url));

  it('answers with what is in the device, and says from when', async () => {
    const { db, next } = await openApp();
    await db.replaceCopies('offline', { '/api/feed': { items: [1] } }, '2026-01-01T00:00:00.000Z');
    const copies = TestBed.inject(Copies);
    const first = get('/api/feed');
    (await next('/api/feed')).error(new ProgressEvent('error'));
    expect(await first).toEqual({ items: [1] });
    expect(copies.dateOf('/api/feed')).toBe('2026-01-01T00:00:00.000Z');

    const second = get('/api/feed');
    (await next('/api/feed')).flush({ items: [2] });
    expect(await second).toEqual({ items: [2] });
    expect(copies.dateOf('/api/feed')).toBeUndefined();
  });

  it('does not hide what the server says no to', async () => {
    const { db, next } = await openApp();
    await db.replaceCopies('offline', { '/api/feed': {} }, '2026-01-01T00:00:00.000Z');
    const asked = get('/api/feed');
    (await next('/api/feed')).flush({}, { status: 404, statusText: 'x' });
    await expect(asked).rejects.toMatchObject({ status: 404 });
  });
});

describe('saved records', () => {
  const bundle = {
    ids: ['marea', 'mbid'],
    release: { id: 'marea', title: 'Marea', artists: [{ id: 'costa', name: 'Costa' }] },
    own: { songs: [] },
    reviews: { items: [], next: null },
    pages: [],
    cover: true,
  } as unknown as Bundle;
  const offline = {
    rated: true,
    feed: { items: [], next: null },
    profiles: [{ profile: { username: 'beto' }, reviews: { items: [], next: null } }],
    pages: [],
    searches: [],
    current: { releaseId: 'marea' },
    recommendations: { status: 'locked', rated: 1, group: [] },
  } as unknown as Offline;

  async function save(app: Awaited<ReturnType<typeof openApp>>) {
    const saved = TestBed.inject(Saved);
    const saving = saved.save('marea');
    (await app.next('/api/resources/release/marea/bundle')).flush(bundle);
    (await app.next('/api/resources/release/marea/cover')).flush(new ArrayBuffer(2000));
    expect(await saving).toBe(true);
    return saved;
  }

  it('are found by any of their ids, and come back when removing them is undone', async () => {
    const app = await openApp();
    const saved = await save(app);
    const record = saved.find('mbid')!;
    expect(record).toMatchObject({ title: 'Marea', artists: 'Costa' });
    expect(record.bytes).toBeGreaterThan(2000);
    const count = await app.db.copies.count();
    const undo = await saved.remove(record);
    expect(saved.records()).toEqual([]);
    expect(await app.db.copies.where({ source: 'release:marea' }).count()).toBe(0);
    await undo();
    expect(saved.find('marea')).toBeDefined();
    expect(await app.db.copies.count()).toBe(count);
  });

  it('go from the last one saved to the first, also after bringing them again', async () => {
    const app = await openApp();
    const saved = TestBed.inject(Saved);
    const titles = () => saved.records().map(({ title }) => title);
    const of = (id: string, title: string) =>
      ({ ...bundle, ids: [id], release: { ...bundle.release, id, title }, cover: false }) as Bundle;
    const bundles = [of('a', 'Arena'), of('c', 'Costa'), of('b', 'Bruma')];
    for (const one of bundles) {
      const saving = saved.save(one.ids[0]!);
      const path = `/api/resources/release/${one.ids[0]}`;
      (await app.next(`${path}/bundle`)).flush(one);
      (await app.next(`${path}/cover`)).flush(null, { status: 404, statusText: 'x' });
      expect(await saving).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(titles()).toEqual(['Bruma', 'Costa', 'Arena']);

    TestBed.inject(HttpClient).get('/api/health').subscribe();
    const health = { status: 'ok', version: 'x', catalog: true, services: {} };
    await vi.waitFor(() => {
      TestBed.tick();
      for (const request of app.http.match('/api/health')) request.flush(health);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const before = saved.find('a')!.date;
    const refreshing = saved.refresh();
    (await app.next('/api/me/offline')).flush(offline);
    (await app.next('/api/sync')).flush({
      results: [],
      saved: bundles.map((one) => ({ id: one.ids[0], bundle: one })),
    });
    await refreshing;
    expect(saved.find('a')!.date).not.toBe(before);
    expect(titles()).toEqual(['Bruma', 'Costa', 'Arena']);

    const undo = await saved.remove(saved.find('c')!);
    expect(titles()).toEqual(['Bruma', 'Arena']);
    await undo();
    expect(titles()).toEqual(['Bruma', 'Costa', 'Arena']);
  });

  it('go away when the person can not see them any more, and so do the profiles', async () => {
    const app = await openApp();
    const saved = await save(app);
    TestBed.inject(HttpClient).get('/api/health').subscribe();
    const health = { status: 'ok', version: 'x', catalog: true, services: {} };
    await vi.waitFor(() => {
      TestBed.tick();
      for (const request of app.http.match('/api/health')) request.flush(health);
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const profile = () => app.db.copies.where({ url: '/api/profiles/beto' }).count();

    let refreshing = saved.refresh();
    (await app.next('/api/me/offline')).flush(offline);
    (await app.next('/api/sync')).flush({ results: [], saved: [{ id: 'marea', bundle }] });
    await refreshing;
    expect(saved.rated()).toBe(true);
    expect(saved.records()).toHaveLength(1);
    expect(await profile()).toBe(1);
    expect(await app.db.copies.where({ url: '/api/me/current' }).count()).toBe(1);

    refreshing = saved.refresh();
    (await app.next('/api/me/offline')).flush({ ...offline, profiles: [] });
    (await app.next('/api/sync')).flush({ results: [], saved: [] });
    await refreshing;
    expect(saved.records()).toEqual([]);
    expect(await profile()).toBe(0);
  });
});
