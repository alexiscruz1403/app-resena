import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import {
  type Me,
  type OwnRelease,
  type OwnReview,
  type Release,
  type SavedReview,
  type Sync as SyncRequest,
  SYNC_CHANGES,
  type SyncChange,
  type SyncConflict,
  type SyncResponse,
  type SyncResult,
} from '@vynlist/shared';
import { firstValueFrom, Subject, timeout } from 'rxjs';
import { Confirm } from '../shared/confirm';
import {
  type Base,
  type Content,
  contentOf,
  keyOf,
  type Outcome,
  sameContent,
  type Target,
} from './changes';
import { Connection } from './connection';
import type { Database, QueuedChange } from './database';
import { LocalDb } from './local-db';
import { Session } from './session';

/** From then on, the change waits in the device and the person goes on. */
const ANSWER_MS = 15_000;
const RETRY_MS = 5_000;
const MAX_RETRY_MS = 5 * 60_000;
/** An average that never stops moving would send the same change for ever. */
const MAX_TRIES = 5;

type NewChange = Pick<QueuedChange, 'type' | 'scores'>;

/**
 * Every change is kept in the device first, and then sent (OFF-3 to OFF-5). Only the person, or an
 * answer of the server, takes one out of the queue.
 */
@Injectable({ providedIn: 'root' })
export class Sync {
  readonly #http = inject(HttpClient);
  readonly #db = inject(LocalDb);
  readonly #session = inject(Session);
  readonly #connection = inject(Connection);
  readonly #confirm = inject(Confirm);

  /** The server has a change. The pages show what it left. */
  readonly applied = new Subject<{ target: Target; result: SavedReview }>();
  /** A change went away without being sent, so what the server has is what counts. */
  readonly dropped = new Subject<Target>();
  /** Whose device this is. Null until it is known, or without a session. */
  readonly owner = signal<string | null>(null);
  /** The queue, in order. */
  readonly changes = signal<QueuedChange[]>([], {
    equal: (a, b) => JSON.stringify(a) === JSON.stringify(b),
  });
  readonly conflicts = computed(() => this.#having('conflict'));
  readonly rejected = computed(() => this.#having('rejected'));
  /** The ones that only need a connection. */
  readonly waiting = computed(() =>
    this.changes().filter(({ status }) => status === 'waiting' || status === 'sent'),
  );
  readonly sending = signal(false);

  /** Of the changes that someone waits for. */
  readonly #outcomes = new Map<string, Outcome>();
  readonly #asked = new Map<string, string>();
  /** One thing at a time with the owner, and with the server. */
  #ready: Promise<unknown> = Promise.resolve();
  #sent: Promise<unknown> = Promise.resolve();
  #retry: ReturnType<typeof setTimeout> | undefined;
  #failures = 0;
  #batch = SYNC_CHANGES;
  #watched = false;

  constructor() {
    effect(() => {
      const status = this.#session.state.status();
      const me = this.#session.me();
      if (status !== 'resolved' && status !== 'local') return;
      this.#ready = this.#ready.then(() => this.#adopt(me)).catch(() => undefined);
    });
  }

  #having(status: QueuedChange['status']): QueuedChange[] {
    return this.changes().filter((change) => change.status === status);
  }

  conflictOf(target: Target): QueuedChange | undefined {
    const key = keyOf(target);
    return this.conflicts().find((change) => change.key === key);
  }

  /** What the person has, counting what the server does not know yet. */
  withPending<T extends OwnReview>(target: Pick<Target, 'kind' | 'id'>, own: T): T {
    const key = keyOf(target);
    const last = this.changes()
      .filter((change) => change.key === key)
      .at(-1);
    return last ? { ...own, score: last.score, body: last.body } : own;
  }

  /** The changes of the device belong to one account. */
  async #adopt(me: Me | null): Promise<void> {
    if (!me) {
      this.owner.set(null);
      this.changes.set([]);
      // Closed here or from another device: the changes wait for the same person to come back.
      const database = await this.#db.open();
      await database.clearDownloads();
      return this.#keepSession(null);
    }
    if (untracked(this.owner) === me.username) return this.#keepSession(me);
    const database = await this.#db.open();
    const before = await database.setting<string>('owner');
    if (before && before !== me.username) {
      const lost = await database.changes.count();
      if (lost && !(await this.#mayLose(before, me.username, lost))) return this.#session.signOut();
      await database.forget();
    }
    await database.settings.put({ name: 'owner', value: me.username });
    await this.#keepSession(me);
    this.changes.set(await database.changes.orderBy('seq').toArray());
    this.owner.set(me.username);
    void this.#watch(database);
  }

  async #keepSession(me: Me | null): Promise<void> {
    const database = await this.#db.open();
    const date = new Date().toISOString();
    await database.copies.put({ source: 'app', url: '/api/auth/session', body: { me }, date });
  }

  #mayLose(before: string, now: string, count: number): Promise<boolean> {
    return this.#confirm.ask({
      heading: 'Hay cambios sin enviar de otra cuenta',
      text: [
        count === 1
          ? `En este dispositivo quedó un cambio de @${before} sin enviar.`
          : `En este dispositivo quedaron ${count} cambios de @${before} sin enviar.`,
        `Si seguís como @${now}, se pierden. Si cancelás, se cierra tu sesión y quedan guardados.`,
      ],
      action: 'Seguir y perderlos',
      danger: true,
    });
  }

  /** Another tab changes the queue too. */
  async #watch(database: Database): Promise<void> {
    if (this.#watched) return;
    this.#watched = true;
    const { liveQuery } = await import('dexie');
    liveQuery(() => database.changes.orderBy('seq').toArray()).subscribe({
      next: (changes) => {
        if (this.owner()) this.changes.set(changes);
      },
      error: () => undefined,
    });
  }

  async #load(database: Database): Promise<void> {
    if (this.owner()) this.changes.set(await database.changes.orderBy('seq').toArray());
  }

  save(target: Target, base: Base, content: Content): Promise<Outcome> {
    return this.#add({ type: 'save', scores: false }, target, base, content);
  }

  /** `scores`: of a record, also the ones of its songs. */
  remove(target: Target, base: Base, scores = false): Promise<Outcome> {
    return this.#add({ type: 'remove', scores }, target, base, { score: null, body: null });
  }

  async #add(what: NewChange, target: Target, base: Base, content: Content): Promise<Outcome> {
    await this.#ready;
    const { kind, id, release } = target;
    const key = keyOf(target);
    const change: Omit<QueuedChange, 'seq'> = {
      ...what,
      ...contentOf(target, content),
      kind,
      id,
      name: target.name,
      release,
      key,
      opId: crypto.randomUUID(),
      version: base.version,
      base: contentOf(target, base),
      status: 'waiting',
      at: new Date().toISOString(),
      tries: 0,
    };
    let database: Database;
    let state: 'added' | 'undone' | 'conflict';
    try {
      database = await this.#db.open();
      change.name = await ownName(database, target);
      state = await database.transaction('rw', database.changes, async () => {
        const last = (await database.changes.where({ key }).sortBy('seq')).at(-1);
        if (last?.status === 'conflict') return 'conflict';
        if (last && last.status !== 'sent' && !last.scores) {
          // Never sent: this one takes its place, and starts from the same version.
          if (what.type === 'save' && sameContent(target, change, last.base)) {
            await database.changes.delete(last.seq);
            return 'undone';
          }
          const { seq, version, base } = last;
          await database.changes.put({ ...change, seq, version, base });
        } else {
          const { score, body } = last ?? {};
          await database.changes.add(
            last ? { ...change, version: null, base: { score: score!, body: body! } } : change,
          );
        }
        return 'added';
      });
      await this.#load(database);
    } catch {
      return this.#sendAlone(change as QueuedChange);
    }
    if (state === 'conflict') return { status: 'conflict' };
    if (state === 'undone') return { status: 'pending' };
    return this.#deliver(change.opId);
  }

  async #deliver(opId: string): Promise<Outcome> {
    this.#outcomes.set(opId, { status: 'pending' });
    await this.send();
    const outcome = this.#outcomes.get(opId)!;
    this.#outcomes.delete(opId);
    return outcome;
  }

  /** Sent again with another id, a change is still the one that someone waits for. */
  #tell(opId: string, outcome: Outcome): void {
    const asked = this.#asked.get(opId) ?? opId;
    this.#asked.delete(opId);
    if (this.#outcomes.has(asked)) this.#outcomes.set(asked, outcome);
  }

  /** Sends everything that waits. Without a connection it does nothing. */
  send(): Promise<void> {
    const run = this.#sent.then(() => this.#sendAll()).catch(() => undefined);
    this.#sent = run;
    return run;
  }

  async #sendAll(): Promise<void> {
    await this.#ready;
    const account = this.owner();
    if (!account || !this.#connection.online()) return;
    clearTimeout(this.#retry);
    const database = await this.#db.open();
    this.#batch = SYNC_CHANGES;
    this.sending.set(true);
    try {
      // Two tabs would send the same changes at once.
      await locked(async () => {
        while (await this.#sendSome(database, account));
      });
    } finally {
      this.sending.set(false);
      await this.#load(database);
    }
  }

  /** True when there may be more. */
  async #sendSome(database: Database, account: string): Promise<boolean> {
    const changes = await database.transaction('rw', database.changes, async () => {
      // The second one of the same thing needs the version that the first one leaves.
      const first = new Map<string, QueuedChange>();
      for (const change of await database.changes.orderBy('seq').toArray()) {
        if (!first.has(change.key)) first.set(change.key, change);
      }
      const ready = [...first.values()]
        .filter(({ status }) => status === 'waiting' || status === 'sent')
        .slice(0, this.#batch);
      await database.changes.bulkPut(ready.map((change) => ({ ...change, status: 'sent' })));
      return ready;
    });
    if (!changes.length) return false;
    let results: SyncResult[];
    try {
      results = await this.#post(account, changes);
    } catch (error) {
      const status = error instanceof HttpErrorResponse ? error.status : 0;
      if (status === 400 || status === 413) {
        // One of them is wrong, and it does not stop the others.
        if (changes.length > 1) this.#batch = 1;
        else await this.#reject(database, changes[0]!, 'El servidor no aceptó este cambio.');
        return true;
      }
      if (![401, 403, 409].includes(status)) this.#retryLater();
      return false;
    }
    this.#failures = 0;
    let again = true;
    for (const result of results) {
      const change = changes.find(({ opId }) => opId === result.opId);
      if (!change) continue;
      if (result.status === 'applied') {
        await this.#drop(database, change, result.version);
        this.#tell(change.opId, { status: 'saved', version: result.version });
        this.applied.next({ target: change, result });
      } else if (result.status === 'conflict') {
        await this.#conflict(database, change, result);
      } else if (result.status === 'rejected') {
        await this.#reject(database, change, result.message);
      } else {
        again = false;
        this.#retryLater();
      }
    }
    return again;
  }

  async #post(account: string, changes: QueuedChange[]): Promise<SyncResult[]> {
    const body: SyncRequest = { account, changes: changes.map(toRequest), saved: [] };
    const response = await firstValueFrom(
      this.#http.post<SyncResponse>('/api/sync', body).pipe(timeout(ANSWER_MS)),
    );
    return response.results;
  }

  #retryLater(): void {
    clearTimeout(this.#retry);
    const delay = Math.min(RETRY_MS * 2 ** this.#failures++, MAX_RETRY_MS);
    this.#retry = setTimeout(() => void this.send(), delay);
  }

  async #conflict(database: Database, change: QueuedChange, conflict: SyncConflict): Promise<void> {
    if (await this.#replaced(database, change)) return;
    const { current } = conflict;
    // Only the average moved, or both devices left the same: there is nothing to choose.
    const nothingToChoose =
      change.tries < MAX_TRIES &&
      (sameContent(change, current, change.base) || sameContent(change, current, change));
    if (nothingToChoose) {
      const opId = crypto.randomUUID();
      const { version } = current;
      const tries = change.tries + 1;
      await database.changes.put({ ...change, opId, version, tries, status: 'waiting' });
      this.#asked.set(opId, this.#asked.get(change.opId) ?? change.opId);
      this.#asked.delete(change.opId);
      return;
    }
    await database.changes.put({ ...change, status: 'conflict', conflict });
    this.#tell(change.opId, { status: 'conflict' });
  }

  async #reject(database: Database, change: QueuedChange, problem: string): Promise<void> {
    if (await this.#replaced(database, change)) return;
    await database.changes.put({ ...change, status: 'rejected', problem });
    this.#tell(change.opId, { status: 'rejected', message: problem });
  }

  /** The server did not take it, and there is a newer one: that one goes in its place. */
  #replaced(database: Database, { seq, key, version, base, scores }: QueuedChange) {
    return database.transaction('rw', database.changes, async () => {
      const next = (await database.changes.where({ key }).sortBy('seq'))[1];
      if (!next || scores) return false;
      await database.changes.delete(seq);
      await database.changes.put({ ...next, version, base });
      return true;
    });
  }

  /** The next change of the same thing goes on from there. */
  #drop(database: Database, change: QueuedChange, version: number, base?: Content) {
    return database.transaction('rw', database.changes, async () => {
      await database.changes.delete(change.seq);
      const next = (await database.changes.where({ key: change.key }).sortBy('seq'))[0];
      if (next?.version === null) {
        await database.changes.put({ ...next, version, base: base ?? next.base });
      }
    });
  }

  /** `both`: the comment of the other version stays too, under the chosen one. */
  async choose(change: QueuedChange, mine: boolean, both: boolean): Promise<Outcome> {
    const { current, sent } = change.conflict!;
    const { version } = current;
    const [chosen, other] = mine ? [sent, current] : [current, sent];
    const base = contentOf(change, current);
    const database = await this.#db.open();
    if (!mine && !both) {
      await this.#drop(database, change, version, base);
      await this.#load(database);
      this.dropped.next(change);
      return { status: 'saved', version };
    }
    const content = contentOf(change, {
      score: chosen.score,
      body: both ? `${chosen.body}\n\n${other.body}` : chosen.body,
    });
    const opId = crypto.randomUUID();
    await database.changes.put({
      ...change,
      ...content,
      type: both ? 'save' : change.type,
      opId,
      version,
      base,
      status: 'waiting',
      at: new Date().toISOString(),
      tries: 0,
      conflict: undefined,
    });
    await this.#load(database);
    return this.#deliver(opId);
  }

  async retry(change: QueuedChange): Promise<Outcome> {
    const database = await this.#db.open();
    await database.changes.put({ ...change, status: 'waiting', problem: undefined });
    await this.#load(database);
    return this.#deliver(change.opId);
  }

  async discard(change: QueuedChange): Promise<void> {
    const database = await this.#db.open();
    await this.#drop(database, change, change.version ?? 0, change.base);
    await this.#load(database);
    this.dropped.next(change);
  }

  /** Signing out: nothing of this person stays. */
  async forget(): Promise<void> {
    this.owner.set(null);
    this.changes.set([]);
    try {
      await (await this.#db.open()).forget();
      await this.#keepSession(null);
    } catch {
      // There was nothing to forget.
    }
  }

  /** The device can not keep anything, so it works as long as there is a connection. */
  async #sendAlone(change: QueuedChange): Promise<Outcome> {
    const account = this.#session.me()?.username ?? '';
    try {
      const [result] = await this.#post(account, [change]);
      if (result?.status === 'applied') {
        this.applied.next({ target: change, result });
        return { status: 'saved', version: result.version };
      }
      if (result?.status === 'rejected') return { status: 'rejected', message: result.message };
      if (result?.status === 'conflict') {
        const { current } = result;
        const again = sameContent(change, current, change.base) && change.tries < MAX_TRIES;
        if (again) {
          const { version } = current;
          const opId = crypto.randomUUID();
          return this.#sendAlone({ ...change, opId, version, tries: change.tries + 1 });
        }
        this.dropped.next(change);
        const message = 'La cambiaste en otro dispositivo. Mirá cómo quedó y probá de nuevo.';
        return { status: 'rejected', message };
      }
    } catch {
      // Said below.
    }
    const message =
      'No pudimos guardarlo, y este navegador no deja guardar en el dispositivo. Probá de nuevo.';
    return { status: 'rejected', message };
  }
}

function toRequest(change: QueuedChange): SyncChange {
  const { type, kind, id, opId, release, score, body, scores } = change;
  const version = change.version ?? 0;
  const what = { kind, id, opId, version, ...(release && { release }) };
  return type === 'save' ? { ...what, type, score, body } : { ...what, type, scores };
}

/**
 * How it is called in what was saved. The page can have the name that Spotify gives, which must not
 * stay in the device (docs/LEGAL.md). Empty when it is not known.
 */
async function ownName(database: Database, { kind, id, release }: Target): Promise<string> {
  const of = kind === 'release' ? id : release;
  if (!of) return '';
  const read = async <T>(path: string) =>
    (await database.copies.where({ url: `/api/${path}/release/${encodeURIComponent(of)}` }).first())
      ?.body as T | undefined;
  const record = await read<Release>('resources');
  if (!record || kind === 'release') return record?.title ?? '';
  const own = await read<OwnRelease>('reviews');
  const song = own?.songs.find(({ trackId }) => trackId === id);
  return (
    record.tracks.find(({ disc, position }) => disc === song?.disc && position === song.position)
      ?.title ?? ''
  );
}

const locked = (run: () => Promise<void>): Promise<void> =>
  'locks' in navigator ? navigator.locks.request('vynlist-sync', run) : run();
