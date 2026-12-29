import { Component, computed, input, linkedSignal } from '@angular/core';

/** The photo, or the first letter of the name over a color of each person (PER-11). */
@Component({
  selector: 'app-avatar',
  host: {
    class: 'avatar grid flex-none place-items-center overflow-hidden rounded-full font-bold',
    'aria-hidden': 'true',
    '[style.--hue]': 'hue()',
  },
  template: `@if (visible(); as url) {
      <img class="size-full object-cover" [src]="url" alt="" (error)="visible.set(null)" />
    } @else {
      {{ initial() }}
    }`,
})
export class Avatar {
  readonly name = input.required<string>();
  readonly username = input.required<string>();
  readonly photo = input<string | null>(null);
  protected readonly visible = linkedSignal(() => this.photo());
  protected readonly initial = computed(() => [...this.name().trim()][0]?.toUpperCase() ?? '?');
  protected readonly hue = computed(() =>
    [...this.username()].reduce((hue, letter) => (hue * 31 + letter.charCodeAt(0)) % 360, 7),
  );
}
