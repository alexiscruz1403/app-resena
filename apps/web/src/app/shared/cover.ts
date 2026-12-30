import { Component, input, linkedSignal } from '@angular/core';
import { Icon } from './icon';

/**
 * A cover, or an icon when there is none (CAT-9). Spotify asks to show its images whole, with
 * nothing on top and 4 px corners.
 */
@Component({
  selector: 'app-cover',
  imports: [Icon],
  host: {
    class:
      'cover grid aspect-square flex-none place-items-center overflow-hidden rounded-small bg-surface-2 text-ink-2',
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
      <app-icon [name]="kind() === 'artist' ? 'profile' : 'disc'" [size]="28" />
    }`,
})
export class Cover {
  readonly url = input.required<string | null>();
  readonly kind = input<'release' | 'artist'>('release');
  /** Empty where the name is already next to it. */
  readonly alt = input('');
  protected readonly visible = linkedSignal(() => this.url());
}
