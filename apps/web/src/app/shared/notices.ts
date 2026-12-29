import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from './icon';

/** Spotify is down, and the page goes on with our own data (CAT-13). */
@Component({
  selector: 'app-spotify-notice',
  imports: [Icon],
  template: `<div
    role="status"
    class="flex flex-wrap items-center gap-3 rounded-base bg-warning px-4 py-3 text-on-warning"
  >
    <app-icon name="warning" />
    <p class="flex-[1_1_12rem]">
      <b class="font-semibold">{{ heading() }}</b> {{ detail() }}
    </p>
    <button
      type="button"
      class="btn bg-surface text-ink"
      [disabled]="busy()"
      (click)="retry.emit()"
    >
      {{ busy() ? 'Reintentando…' : 'Reintentar' }}
    </button>
  </div>`,
})
export class SpotifyNotice {
  readonly heading = input('Spotify no responde.');
  readonly detail = input.required<string>();
  readonly busy = input(false);
  readonly retry = output();
}

@Component({
  selector: 'app-load-error',
  imports: [Icon],
  template: `<div role="alert" class="grid justify-items-start gap-4">
    <app-icon class="text-ink-2" name="warning" [size]="32" />
    <h2 class="title-2">{{ heading() }}</h2>
    <p class="max-w-[55ch]">{{ detail() }}</p>
    <button type="button" class="btn btn-primary" (click)="retry.emit()">Reintentar</button>
  </div>`,
})
export class LoadError {
  readonly heading = input.required<string>();
  readonly detail = input('El problema es nuestro, no de tu conexión. Probá de nuevo en un rato.');
  readonly retry = output();
}

@Component({
  selector: 'app-not-found',
  imports: [RouterLink],
  template: `<div class="grid justify-items-start gap-4">
    <h1 class="title-1">{{ heading() }}</h1>
    <p>Puede que el enlace esté mal o que ya no exista.</p>
    <a class="btn btn-primary" [routerLink]="link().path">{{ link().text }}</a>
  </div>`,
})
export class NotFound {
  readonly heading = input.required<string>();
  readonly link = input({ path: '/search', text: 'Ir a buscar' });
}
