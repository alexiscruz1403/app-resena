import { httpResource } from '@angular/common/http';
import { computed, inject, Injectable } from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { type CanActivateFn, Router } from '@angular/router';
import type { Salud } from '@vynlist/shared';
import { filter, map, take } from 'rxjs';

@Injectable({ providedIn: 'root' })
export class Estado {
  readonly salud = httpResource<Salud>(() => '/api/salud');

  /** The catalog is closed in production until there are accounts. */
  readonly catalogo = computed(() => this.salud.hasValue() && this.salud.value().catalogo);
}

/** With the API down the page opens anyway: it explains the problem and lets the person retry. */
export const conCatalogo: CanActivateFn = () => {
  const estado = inject(Estado);
  const inicio = inject(Router).createUrlTree(['/']);
  return toObservable(estado.salud.status).pipe(
    filter((status) => status === 'resolved' || status === 'error'),
    take(1),
    map((status) => status === 'error' || estado.catalogo() || inicio),
  );
};
