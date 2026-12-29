import { httpResource } from '@angular/common/http';
import { computed, inject, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import type { Notices as NoticesData } from '@vynlist/shared';
import { filter } from 'rxjs';
import { Session } from './session';

const NONE: NoticesData = { requests: 0, hidden: 0, reports: 0 };
const MAX_AGE_MS = 60_000;

/** What waits for the person. Asked again while they move around, not all the time. */
@Injectable({ providedIn: 'root' })
export class Notices {
  readonly #session = inject(Session);
  readonly #member = computed(() => !!this.#session.me()?.termsAccepted);
  readonly #state = httpResource<NoticesData>(() =>
    this.#member() ? '/api/me/notices' : undefined,
  );
  /** Not knowing them is not a problem to show. */
  readonly current = computed(() => (this.#state.hasValue() ? this.#state.value() : NONE));
  #asked = Date.now();

  constructor() {
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => {
        if (Date.now() - this.#asked > MAX_AGE_MS) this.refresh();
      });
  }

  refresh(): void {
    this.#asked = Date.now();
    this.#state.reload();
  }
}
