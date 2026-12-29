import { effect, inject, Injectable, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { Session } from './session';

const MAX_LISTS = 20;

/**
 * The lists the person left, only in memory. Going back shows them at once, with the height they
 * had, so the router can also bring back the scroll position.
 */
@Injectable({ providedIn: 'root' })
export class KeptLists {
  readonly #lists = new Map<string, unknown>();
  readonly #router = inject(Router);
  readonly #session = inject(Session);

  constructor() {
    let owner = untracked(this.#session.me)?.username;
    effect(() => {
      const username = this.#session.me()?.username;
      if (username !== owner) this.#lists.clear();
      owner = username;
    });
  }

  /** While a page is created. Nothing, unless the person is going back or forward to it. */
  returning(): boolean {
    return this.#router.currentNavigation()?.trigger === 'popstate';
  }

  get<T>(key: string): T | undefined {
    return this.#lists.get(key) as T | undefined;
  }

  keep(key: string, list: unknown): void {
    if (!untracked(this.#session.me)) return;
    this.#lists.delete(key);
    this.#lists.set(key, list);
    if (this.#lists.size > MAX_LISTS) this.#lists.delete(this.#lists.keys().next().value!);
  }
}
