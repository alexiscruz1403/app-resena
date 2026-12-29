import { Injectable, signal } from '@angular/core';
import type { Database } from './database';

/** The database of the device, loaded apart so the app starts faster. */
@Injectable({ providedIn: 'root' })
export class LocalDb {
  #database: Promise<Database> | undefined;
  /** False when the browser does not let keep anything, as in some private windows. */
  readonly available = signal(true);

  open(): Promise<Database> {
    return (this.#database ??= import('./database')
      .then(({ open }) => open())
      .catch((error: unknown) => {
        this.available.set(false);
        throw error;
      }));
  }
}
