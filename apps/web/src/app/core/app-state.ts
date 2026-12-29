import { httpResource } from '@angular/common/http';
import { computed, inject, Injectable } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { type CanActivateFn, Router } from '@angular/router';
import type { Health } from '@vynlist/shared';
import { filter, map, take } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class AppState {
  readonly health = httpResource<Health>(() => '/api/health');

  /** The catalog is closed in production until there are accounts. */
  readonly catalog = computed(() => this.health.hasValue() && this.health.value().catalog);
}

/** With the API down the page opens anyway: it explains the problem and lets the person retry. */
export const catalogGuard: CanActivateFn = () => {
  const appState = inject(AppState);
  const home = inject(Router).createUrlTree(['/']);
  return toObservable(appState.health.status).pipe(
    filter((status) => status === 'resolved' || status === 'error'),
    take(1),
    map((status) => status === 'error' || appState.catalog() || home),
  );
};
