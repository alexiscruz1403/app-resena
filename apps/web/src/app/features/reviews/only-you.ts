import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Icon } from '../../shared/icon';

/** Next to something of one's own that the administration hid (OCU-3). */
@Component({
  selector: 'app-only-you',
  imports: [Icon, RouterLink],
  host: { class: 'flex items-start gap-2.5 text-ink-2' },
  template: `<app-icon class="mt-0.5" name="lock" [size]="18" />
    <p>
      {{ text() }}.
      <a class="underline underline-offset-4" routerLink="/hidden">Ver el motivo</a>
    </p>`,
})
export class OnlyYou {
  readonly text = input.required<string>();
}
