import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  type Bundle,
  type ErrorResponse,
  type Offline,
  type OwnRelease,
  type RecentSearches,
  SYNC_SAVED,
  type Sync as SyncRequest,
  type SyncResponse,
} from '@vinlist/shared';
import { firstValueFrom, merge } from 'rxjs';
import { artistNames } from '../shared/text';
import { Toasts } from '../shared/toasts';
import { AppState } from './app-state';
import type { Target } from './changes';
import { Connection } from './connection';
import type { Copy, Database, SavedRecord } from './database';
import { LocalDb } from './local-db';
import { Session } from './session';
import { Sync } from './sync';

/** Older than this, the copies are asked again when there is an occasion. */
const MAX_AGE_MS = 10 * 60_000;
/** Rating a whole record song by song brings the averages once. */
const SETTLE_MS = 5_000;

const sourceOf = (id: string) => `release:${id}`;
const copiesOf = ({ ids, release, own, reviews, pages }: Bundle): Record<string, unknown> => ({
  ...Object.fromEntries(
    ids.map(encodeURIComponent).flatMap((id) => [
      [`/api/resources/release/${id}`, release],
      [`/api/reviews/release/${id}`, own],
      [`/api/resources/release/${id}/reviews`, reviews],
    ]),
  ),
  ...Object.fromEntries(pages.map((page) => [`/api/reviews/${page.id}`, page])),
});
const savedAt = ({ savedAt, date }: SavedRecord) => savedAt ?? date;
const sizeOf = (value: unknown) => new Blob([JSON.stringify(value)]).size;

/** The records of the device (OFF-2), and the copies of what is not asked for (OFF-7). */
@Injectable({ providedIn: 'root' })
export class Saved {
  readonly #http = inject(HttpClient);
  readonly #db = inject(LocalDb);
  readonly #sync = inject(Sync);
  readonly #connection = inject(Connection);
  readonly #session = inject(Session);
  readonly #appState = inject(AppState);
  readonly #toasts = inject(Toasts);
  readonly #destroy = inject(DestroyRef);

  readonly records = signal<SavedRecord[]>([]);
  /** Once they are read, an empty list means that there are none. */
  readonly loaded = signal(false);
  /** Whether this person rated something. */
  readonly rated = signal(false);
  readonly #busy = signal<ReadonlySet<string>>(new Set());
  readonly #covers = new Map<string, { bytes: ArrayBuffer; url: string }>();
  #refreshing: Promise<void> = Promise.resolve();
  #settle: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    effect(() => {
      const owner = this.#sync.owner();
      untracked(() => void this.#load(owner));
    });
  }

  /** From the app itself: keeps everything up to date while it is open. */
  start(): void {
    const ready = computed(() => this.#sync.owner() !== null && this.#appState.catalog());
    effect(() => {
      if (ready()) untracked(() => void this.#update(true));
    });
    const visible = () => {
      if (!document.hidden) void this.#update(false);
    };
    document.addEventListener('visibilitychange', visible);
    this.#destroy.onDestroy(() => document.removeEventListener('visibilitychange', visible));
    this.#connection.back.pipe(takeUntilDestroyed(this.#destroy)).subscribe(() => {
      this.#session.revalidate().catch(() => undefined);
      void this.#update(true);
    });
    this.#sync.applied
      .pipe(takeUntilDestroyed(this.#destroy))
      .subscribe(({ target, result }) => void this.#keepOwn(target, result.release));
    merge(this.#sync.applied, this.#sync.dropped)
      .pipe(takeUntilDestroyed(this.#destroy))
      .subscribe(() => {
        clearTimeout(this.#settle);
        this.#settle = setTimeout(() => void this.refresh(), SETTLE_MS);
      });
  }

  /** Opening the app and being back always ask: someone may have lost access to what is kept. */
  async #update(always: boolean): Promise<void> {
    await this.#sync.send();
    if (always) return this.refresh();
    const owner = this.#sync.owner();
    if (!owner) return;
    try {
      const date = await (await this.#db.open()).setting<number>('refreshed');
      if (!date || Date.now() - date > MAX_AGE_MS) await this.refresh();
    } catch {
      // Nothing is kept, so there is nothing to refresh.
    }
  }

  /** At once: without it, losing the connection now would show the scores of before. */
  async #keepOwn(target: Target, own: OwnRelease | null): Promise<void> {
    const record = this.find((target.kind === 'release' ? target.id : target.release) ?? '');
    if (!record || !own) return;
    const { copies } = await this.#db.open();
    for (const id of record.ids) {
      const key: [string, string] = [
        sourceOf(record.id),
        `/api/reviews/release/${encodeURIComponent(id)}`,
      ];
      await copies.update(key, { body: own });
    }
  }

  async #load(owner: string | null): Promise<void> {
    try {
      const database = await this.#db.open();
      const records = owner ? await database.records.toArray() : [];
      this.rated.set(!!owner && !!(await database.setting<boolean>('rated')));
      // The last one saved goes first.
      this.records.set(
        records.sort(
          (a, b) => savedAt(b).localeCompare(savedAt(a)) || a.title.localeCompare(b.title, 'es'),
        ),
      );
    } catch {
      this.records.set([]);
    }
    this.loaded.set(true);
  }

  find(id: string): SavedRecord | undefined {
    return this.records().find((record) => record.ids.includes(id));
  }
  busy(id: string): boolean {
    return this.#busy().has(id);
  }

  /** The cover that is in the device. */
  cover(id: string): string | null {
    const record = this.find(id);
    if (!record?.cover) return null;
    const { bytes, type } = record.cover;
    const before = this.#covers.get(record.id);
    if (before?.bytes === bytes) return before.url;
    if (before) URL.revokeObjectURL(before.url);
    const url = URL.createObjectURL(new Blob([bytes], { type }));
    this.#covers.set(record.id, { bytes, url });
    return url;
  }

  async save(id: string): Promise<boolean> {
    if (this.busy(id)) return false;
    this.#busy.update((busy) => new Set(busy).add(id));
    try {
      const database = await this.#db.open();
      const owner = this.#sync.owner();
      const path = `/api/resources/release/${encodeURIComponent(id)}`;
      const [bundle, cover] = await Promise.all([
        firstValueFrom(this.#http.get<Bundle>(`${path}/bundle`)),
        this.#cover(id),
      ]);
      if (owner !== this.#sync.owner()) return false;
      await this.#put(database, id, bundle, bundle.cover ? cover : null);
      await this.#load(owner);
      // The browser can say no, and then it may delete them when it needs room.
      await navigator.storage?.persist?.().catch(() => false);
      return true;
    } catch (error) {
      this.#toasts.show(messageOf(error, this.#db.available()));
      return false;
    } finally {
      this.#busy.update((busy) => new Set([...busy].filter((other) => other !== id)));
    }
  }

  async #cover(id: string): Promise<SavedRecord['cover']> {
    try {
      const { body, headers } = await firstValueFrom(
        this.#http.get(`/api/resources/release/${encodeURIComponent(id)}/cover`, {
          responseType: 'arraybuffer',
          observe: 'response',
        }),
      );
      return body && { bytes: body, type: headers.get('Content-Type') ?? 'image/jpeg' };
    } catch (error) {
      // Asked again with the next refresh, unless there is none.
      return error instanceof HttpErrorResponse && error.status === 404 ? null : undefined;
    }
  }

  async #put(
    database: Database,
    id: string,
    bundle: Bundle,
    cover: SavedRecord['cover'],
  ): Promise<void> {
    const date = new Date().toISOString();
    const record: SavedRecord = {
      id,
      ids: bundle.ids.includes(id) ? bundle.ids : [id, ...bundle.ids],
      title: bundle.release.title,
      artists: artistNames(bundle.release),
      cover,
      date,
      bytes: sizeOf(bundle) + (cover?.bytes.byteLength ?? 0),
    };
    await database.transaction('rw', database.records, database.copies, async () => {
      // Bringing it again does not change its place.
      const before = await database.records.get(id);
      await database.records.put({ ...record, savedAt: before ? savedAt(before) : date });
      const copies = copiesOf({ ...bundle, ids: record.ids });
      await database.replaceCopies(sourceOf(id), copies, date);
    });
  }

  /** Gives back how to undo it, without downloading it again. */
  async remove({ id }: SavedRecord): Promise<() => Promise<void>> {
    const database = await this.#db.open();
    const owner = this.#sync.owner();
    let record: SavedRecord | undefined;
    let copies: Copy[] = [];
    await database.transaction('rw', database.records, database.copies, async () => {
      record = await database.records.get(id);
      copies = await database.copies.where({ source: sourceOf(id) }).toArray();
      await database.records.delete(id);
      await database.copies.where({ source: sourceOf(id) }).delete();
    });
    await this.#load(owner);
    return async () => {
      if (!record || owner !== this.#sync.owner()) return;
      await database.records.put(record);
      await database.copies.bulkPut(copies);
      await this.#load(owner);
    };
  }

  /** Brings again everything that is kept. What the person can no longer see goes away. */
  refresh(): Promise<void> {
    this.#refreshing = this.#refreshing.then(() => this.#refresh()).catch(() => undefined);
    return this.#refreshing;
  }

  async #refresh(): Promise<void> {
    const account = this.#sync.owner();
    if (!account || !this.#appState.catalog() || !this.#connection.online()) return;
    const database = await this.#db.open();
    const offline = await firstValueFrom(this.#http.get<Offline>('/api/me/offline'));
    if (this.#sync.owner() !== account) return;
    await database.replaceCopies('offline', offlineCopies(offline), new Date().toISOString());
    await database.settings.put({ name: 'rated', value: offline.rated });

    const records = await database.records.toArray();
    for (let at = 0; at < records.length; at += SYNC_SAVED) {
      const some = records.slice(at, at + SYNC_SAVED);
      const body: SyncRequest = { account, changes: [], saved: some.map(({ id }) => id) };
      const { saved } = await firstValueFrom(this.#http.post<SyncResponse>('/api/sync', body));
      if (this.#sync.owner() !== account) return;
      for (const { id, title, cover } of some) {
        const bundle = saved.find((one) => one.id === id)?.bundle;
        // Removed by the person in the meantime.
        if (!(await database.records.get(id))) continue;
        if (bundle) {
          const known = cover === undefined && bundle.cover ? await this.#cover(id) : cover;
          await this.#put(database, id, bundle, known);
        } else {
          await this.remove({ id } as SavedRecord);
          this.#toasts.show(`“${title}” ya no está en la app y salió de tus guardados`);
        }
      }
    }
    await database.settings.put({ name: 'refreshed', value: Date.now() });
    await this.#load(account);
  }
}

const offlineCopies = ({
  feed,
  profiles,
  pages,
  searches,
  current,
  recommendations,
}: Offline): Record<string, unknown> => ({
  '/api/feed': feed,
  '/api/recommendations': recommendations,
  '/api/me/current': current,
  '/api/searches': { searches } satisfies RecentSearches,
  ...Object.fromEntries(
    profiles.flatMap(({ profile, reviews }) => {
      const url = `/api/profiles/${encodeURIComponent(profile.username)}`;
      return [
        [url, profile],
        [`${url}/reviews`, reviews],
      ];
    }),
  ),
  ...Object.fromEntries(pages.map((page) => [`/api/reviews/${page.id}`, page])),
});

function messageOf(error: unknown, available: boolean): string {
  if (!available) return 'Este navegador no deja guardar en el dispositivo.';
  if (error instanceof HttpErrorResponse) {
    return error.status === 409 || error.status === 429
      ? (error.error as ErrorResponse).message
      : 'No pudimos descargar el disco. Probá de nuevo.';
  }
  return 'No pudimos guardar el disco. Puede que falte lugar en el dispositivo.';
}
