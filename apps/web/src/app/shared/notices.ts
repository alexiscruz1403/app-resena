import { Component, computed, inject, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppState } from '../core/app-state';
import { Connection } from '../core/connection';
import { onBack } from '../core/on-back';
import { Sync } from '../core/sync';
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

/** There is no connection, or no service. What can be done goes after it. */
@Component({
  selector: 'app-offline-notice',
  imports: [Icon],
  template: `<p
    role="status"
    class="flex items-start gap-3 rounded-base bg-warning px-4 py-3 text-on-warning"
  >
    <app-icon class="mt-0.5" name="offline" />
    <span
      ><b class="font-semibold">{{ connection.problem() }}</b> {{ detail() }}</span
    >
  </p>`,
})
export class OfflineNotice {
  readonly detail = input.required<string>();
  protected readonly connection = inject(Connection);
}

/** Tries again on its own when the connection is back. */
@Component({
  selector: 'app-load-error',
  imports: [Icon, RouterLink],
  template: `<div role="alert" class="grid justify-items-start gap-4">
    <app-icon
      class="text-ink-2"
      [name]="connection.state() === 'offline' ? 'offline' : 'warning'"
      [size]="32"
    />
    @if (connection.state() === 'offline') {
      <h2 class="title-2 wrap-anywhere">{{ offlineHeading() }}</h2>
      <p class="max-w-[55ch]">{{ offlineDetail() }}</p>
    } @else {
      <h2 class="title-2">{{ heading() }}</h2>
      <p class="max-w-[55ch]">
        {{ detail() }}
        @if (sync.changes().length) {
          Lo que tenías sin enviar sigue guardado.
        }
      </p>
    }
    <div class="flex flex-wrap gap-2.5">
      @if (connection.state() === 'offline' && saved()) {
        <a class="btn btn-primary" routerLink="/saved">Ver guardados</a>
        <button type="button" class="btn" (click)="retry.emit()">Reintentar</button>
      } @else {
        <button type="button" class="btn btn-primary" (click)="retry.emit()">Reintentar</button>
        @if (!connection.online() && saved()) {
          <a class="btn" routerLink="/saved">Ver guardados</a>
        }
      }
    </div>
  </div>`,
})
export class LoadError {
  readonly heading = input.required<string>();
  readonly detail = input('El problema es nuestro, no de tu conexión. Probá de nuevo en un rato.');
  readonly offlineHeading = input('Esto necesita conexión');
  readonly offlineDetail = input(
    'Cuando vuelva, lo vas a poder ver. Los discos que descargaste sí están disponibles.',
  );
  readonly retry = output();
  protected readonly connection = inject(Connection);
  protected readonly sync = inject(Sync);
  readonly #appState = inject(AppState);
  protected readonly saved = computed(() => !!this.sync.owner() && this.#appState.catalog());

  constructor() {
    onBack(() => this.retry.emit());
  }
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
