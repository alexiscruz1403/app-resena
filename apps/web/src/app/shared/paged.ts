import { computed, signal } from '@angular/core';
import type { Observable, Subscription } from 'rxjs';

/** A list that grows with each page. */
export class Paged<T> {
  readonly pages = signal<T[]>([]);
  readonly last = computed(() => this.pages().at(-1));
  readonly loading = signal(false);
  readonly failed = signal(false);
  /** The last request was for one more page, not for the list from the start. */
  readonly appending = signal(false);
  #request: Subscription | undefined;

  /** What there was stays until the answer arrives, or if it fails. */
  load(source: Observable<T>, append: boolean): void {
    this.#request?.unsubscribe();
    this.appending.set(append);
    this.failed.set(false);
    this.loading.set(true);
    this.#request = source.subscribe({
      next: (page) => {
        this.pages.update((previous) => (append ? [...previous, page] : [page]));
        this.loading.set(false);
      },
      error: () => {
        this.failed.set(true);
        this.loading.set(false);
      },
    });
  }

  /** Stops waiting, and shows these instead. */
  reset(pages: T[] = []): void {
    this.stop();
    this.pages.set(pages);
    this.failed.set(false);
    this.loading.set(false);
  }

  stop(): void {
    this.#request?.unsubscribe();
  }

  /** Whether the pages are of the current list, and not of the one before. */
  settled(): boolean {
    return this.pages().length > 0 && (this.appending() || !(this.loading() || this.failed()));
  }
}
