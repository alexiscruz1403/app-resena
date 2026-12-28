import { Component, computed, input } from '@angular/core';

const TRAZOS = {
  inicio: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z',
  buscar: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16.2 16.2 21 21',
  perfil: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.5 21a7.5 7.5 0 0 1 15 0',
  disco: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  play: 'M7 4.5v15l12-7.5z',
  fuera: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  atras: 'M15 5l-7 7 7 7',
  sigue: 'M9 5l7 7-7 7',
  alerta: 'M12 4 2.5 20h19zM12 10v4M12 17h.01',
} as const;

export type NombreIcono = keyof typeof TRAZOS;

/** Always decorative: the name goes in the text or in the button next to it. */
@Component({
  selector: 'app-icono',
  host: { class: 'inline-flex flex-none', 'aria-hidden': 'true' },
  template: `<svg
    [attr.width]="medida()"
    [attr.height]="medida()"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    <path [attr.d]="trazo()" />
  </svg>`,
})
export class Icono {
  readonly nombre = input.required<NombreIcono>();
  readonly medida = input(20);
  protected readonly trazo = computed(() => TRAZOS[this.nombre()]);
}
