import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icono } from './icono';

/** Spotify is down, and the page goes on with our own data (CAT-13). */
@Component({
  selector: 'app-aviso-spotify',
  imports: [Icono],
  template: `<div
    role="status"
    class="flex flex-wrap items-center gap-3 rounded-base bg-alerta px-4 py-3 text-sobre-alerta"
  >
    <app-icono nombre="alerta" />
    <p class="flex-[1_1_12rem]">
      <b class="font-semibold">{{ titulo() }}</b> {{ detalle() }}
    </p>
    <button
      type="button"
      class="btn bg-superficie text-tinta"
      [disabled]="ocupado()"
      (click)="reintentar.emit()"
    >
      {{ ocupado() ? 'Reintentando…' : 'Reintentar' }}
    </button>
  </div>`,
})
export class AvisoSpotify {
  readonly titulo = input('Spotify no responde.');
  readonly detalle = input.required<string>();
  readonly ocupado = input(false);
  readonly reintentar = output();
}

@Component({
  selector: 'app-error-carga',
  imports: [Icono],
  template: `<div role="alert" class="grid justify-items-start gap-4">
    <app-icono class="text-tinta-2" nombre="alerta" [medida]="32" />
    <h2 class="titulo-2">{{ titulo() }}</h2>
    <p class="max-w-[55ch]">{{ detalle() }}</p>
    <button type="button" class="btn btn-primario" (click)="reintentar.emit()">Reintentar</button>
  </div>`,
})
export class ErrorCarga {
  readonly titulo = input.required<string>();
  readonly detalle = input('El problema es nuestro, no de tu conexión. Probá de nuevo en un rato.');
  readonly reintentar = output();
}

@Component({
  selector: 'app-no-existe',
  imports: [RouterLink],
  template: `<div class="grid justify-items-start gap-4">
    <h1 class="titulo-1">{{ titulo() }}</h1>
    <p>Puede que el enlace esté mal o que ya no exista.</p>
    <a class="btn btn-primario" routerLink="/buscar">Ir a buscar</a>
  </div>`,
})
export class NoExiste {
  readonly titulo = input.required<string>();
}
