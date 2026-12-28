import { Component, input, linkedSignal } from '@angular/core';
import { Icono } from './icono';

/**
 * A cover, or an icon when there is none (CAT-9). Spotify asks to show its images whole, with
 * nothing on top and 4 px corners.
 */
@Component({
  selector: 'app-tapa',
  imports: [Icono],
  host: {
    class:
      'grid aspect-square flex-none place-items-center overflow-hidden rounded-chico bg-superficie-2 text-tinta-2',
  },
  template: `@if (visible(); as url) {
      <img
        class="size-full object-contain"
        [src]="url"
        [alt]="alt()"
        width="300"
        height="300"
        decoding="async"
        referrerpolicy="no-referrer"
        (error)="visible.set(null)"
      />
    } @else {
      <app-icono [nombre]="tipo() === 'artista' ? 'perfil' : 'disco'" [medida]="28" />
    }`,
})
export class Tapa {
  readonly url = input.required<string | null>();
  readonly tipo = input<'disco' | 'artista'>('disco');
  /** Empty where the name is already next to it. */
  readonly alt = input('');
  protected readonly visible = linkedSignal(() => this.url());
}
