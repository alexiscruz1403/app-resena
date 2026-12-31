import type { SyncConflict } from '@vinlist/shared';
import { Dexie, type EntityTable, type Table } from 'dexie';
import type { Content, Target } from './changes';

/**
 * A change that the server does not have yet, or that waits for the person. Its name is empty when
 * the record is not saved.
 */
export interface QueuedChange extends Target, Content {
  /** The order they were made in. */
  seq: number;
  key: string;
  /** Identifies it in the server: sending it again does nothing. */
  opId: string;
  type: 'save' | 'remove';
  /** Of a record: also removes the scores of its songs. */
  scores: boolean;
  /** The one it starts from. Null while it waits for the change before it. */
  version: number | null;
  /** What there was in that version. */
  base: Content;
  /** `sent`: the answer did not arrive, so the server may have it. */
  status: 'waiting' | 'sent' | 'conflict' | 'rejected';
  at: string;
  /** Times that it was sent again without asking, because nothing the person sees had changed. */
  tries: number;
  conflict?: SyncConflict | undefined;
  problem?: string | undefined;
}

/** A record kept in the device. Its data is in the copies. */
export interface SavedRecord {
  id: string;
  /** All the ids that open it. */
  ids: string[];
  title: string;
  artists: string;
  /** From Cover Art Archive. Null when there is none, undefined when it could not be brought. */
  cover?: { type: string; bytes: ArrayBuffer } | null | undefined;
  /** When it was downloaded the last time. */
  date: string;
  /** When the person saved it. Missing in the ones from before it was kept. */
  savedAt?: string | undefined;
  bytes: number;
}

/** What a request answered, to show it without a connection. */
export interface Copy {
  /** What brought it, which also replaces it: `app`, `offline` or `release:{id}`. */
  source: string;
  url: string;
  body: unknown;
  date: string;
}

class Database extends Dexie {
  declare changes: EntityTable<QueuedChange, 'seq'>;
  declare records: EntityTable<SavedRecord, 'id'>;
  declare copies: Table<Copy, [string, string]>;
  declare settings: EntityTable<{ name: string; value: unknown }, 'name'>;

  constructor() {
    super('vinlist');
    this.version(1).stores({
      changes: '++seq, key',
      records: 'id, *ids',
      copies: '[source+url], url, source',
      settings: 'name',
    });
  }

  async setting<T>(name: string): Promise<T | undefined> {
    return (await this.settings.get(name))?.value as T | undefined;
  }

  /** As a whole: what is not there any more goes away. */
  replaceCopies(source: string, bodies: Record<string, unknown>, date: string): Promise<unknown> {
    return this.transaction('rw', this.copies, async () => {
      await this.copies.where({ source }).delete();
      await this.copies.bulkPut(
        Object.entries(bodies).map(([url, body]) => ({ source, url, body, date })),
      );
    });
  }

  /** Everything but the changes, which only the person can discard. */
  clearDownloads(): Promise<unknown> {
    return this.transaction('rw', this.records, this.copies, this.settings, () =>
      Promise.all([
        this.records.clear(),
        // What the app needs to open is not of anyone.
        this.copies.where('source').notEqual('app').delete(),
        this.settings.where('name').notEqual('owner').delete(),
      ]),
    );
  }

  /** The changes too. */
  async forget(): Promise<void> {
    await this.transaction('rw', this.tables, async () => {
      await this.clearDownloads();
      await this.changes.clear();
      await this.settings.clear();
    });
  }
}
export type { Database };

export async function open(): Promise<Database> {
  const database = new Database();
  await database.open();
  return database;
}
