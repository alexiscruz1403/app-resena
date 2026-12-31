import { Component, computed, inject, linkedSignal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppState } from '../../core/app-state';
import { type Device, Install } from '../../core/install';
import { Session } from '../../core/session';
import { Icon } from '../../shared/icon';

const DEVICES: { device: Device; name: string }[] = [
  { device: 'iphone', name: 'iPhone o iPad' },
  { device: 'android', name: 'Android' },
  { device: 'computer', name: 'Computadora' },
];

/** How to install it in each device (OFF-6). */
@Component({
  selector: 'app-install-page',
  imports: [Icon, RouterLink],
  styles: `
    /* Numbered instructions. */
    .steps {
      display: grid;
      gap: 1rem;
      counter-reset: step;
    }
    .steps li {
      display: grid;
      grid-template-columns: 2rem minmax(0, 1fr);
      counter-increment: step;
    }
    .steps li::before {
      color: var(--color-primary-text);
      font-size: 1.375rem;
      font-weight: 700;
      line-height: 1.1;
      content: counter(step);
    }
  `,
  template: `<div class="page">
    <h1 class="title-1" tabindex="-1">Instalar la app</h1>
    @if (install.installed()) {
      <div class="empty">
        <app-icon class="text-ink-2" name="done" [size]="32" />
        <h2 class="title-2">Ya está instalada</h2>
        <p>
          Abrila desde su ícono. Tus descargas quedan guardadas aunque no la abras por un tiempo.
        </p>
        <a class="btn btn-primary" [routerLink]="home().path">{{ home().text }}</a>
      </div>
    } @else if (install.installing()) {
      <div class="empty" role="status">
        <app-icon class="text-ink-2" name="download" [size]="32" />
        <h2 class="title-2">Instalando la app…</h2>
        <p>Cuando termine vas a ver su ícono en el dispositivo.</p>
      </div>
    } @else {
      <p class="max-w-[65ch]">
        Se abre desde su propio ícono y no ocupa casi lugar. Además cuida tus descargas: Safari
        borra los datos de una página que no visitás en siete días, y con la app instalada eso no
        pasa.
      </p>
      <div class="flex flex-wrap gap-2" role="group" aria-label="Tu dispositivo">
        @for (option of devices; track option.device) {
          <button
            type="button"
            class="btn chip"
            [attr.aria-pressed]="option.device === device()"
            (click)="device.set(option.device)"
          >
            {{ option.name }}
          </button>
        }
      </div>
      <section class="panel" aria-live="polite">
        @switch (device()) {
          @case ('iphone') {
            <p>En iPhone y iPad se instala desde Safari:</p>
            <ol class="steps">
              <li>
                <span
                  >Abrí esta página en Safari y tocá
                  <b class="font-semibold">Compartir</b>&nbsp;<app-icon
                    class="align-[-0.2em]"
                    name="share"
                  />. Si no lo ves, está en el menú de los tres puntos.</span
                >
              </li>
              <li>
                <span>Bajá en la lista y tocá <b class="font-semibold">Agregar a Inicio</b>.</span>
              </li>
              <li>
                <span
                  >Tocá <b class="font-semibold">Agregar</b> y abrí la app desde su ícono. Puede
                  pedirte que inicies sesión de nuevo.</span
                >
              </li>
            </ol>
          }
          @case ('android') {
            @if (install.ready()) {
              <p>El navegador te va a pedir que confirmes.</p>
              <button type="button" class="btn btn-primary" (click)="install.install()">
                <app-icon name="download" [size]="18" />Instalar la app
              </button>
            } @else {
              <p>
                Abrí el menú del navegador y elegí
                <b class="font-semibold">Instalar app</b> o
                <b class="font-semibold">Agregar a la pantalla principal</b>.
              </p>
            }
          }
          @default {
            @if (install.ready()) {
              <p>El navegador te va a pedir que confirmes.</p>
              <button type="button" class="btn btn-primary" (click)="install.install()">
                <app-icon name="download" [size]="18" />Instalar la app
              </button>
            } @else {
              <p>
                En Chrome o Edge, abrí el menú del navegador y elegí
                <b class="font-semibold">Instalar</b>.
              </p>
            }
            <p class="text-[0.875rem] text-ink-2">
              En Safari para Mac, elegí Archivo y después “Agregar al Dock”. En otros navegadores
              podés seguir usándola en una pestaña.
            </p>
          }
        }
      </section>
    }
  </div>`,
})
export class InstallPage {
  protected readonly install = inject(Install);
  protected readonly devices = DEVICES;
  protected readonly device = linkedSignal(() => this.install.device);
  readonly #session = inject(Session);
  readonly #appState = inject(AppState);
  /** The saved records are only for someone who is in. */
  protected readonly home = computed(() =>
    this.#session.me()?.termsAccepted && this.#appState.catalog()
      ? { path: '/saved', text: 'Ver guardados' }
      : { path: '/', text: 'Ir al inicio' },
  );
}
