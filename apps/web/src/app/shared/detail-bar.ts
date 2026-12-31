import { booleanAttribute, Component, inject, input, output } from '@angular/core';
import { Back } from '../core/back';
import { Connection } from '../core/connection';
import { Icon } from './icon';

export const REFRESH_FAILED = 'No pudimos refrescar. Probá de nuevo';

/** On top of a detail: going back and, where there is what to bring again, refreshing. */
@Component({
  selector: 'app-detail-bar',
  imports: [Icon],
  host: { class: 'flex flex-wrap justify-between gap-2.5' },
  template: `<button type="button" class="btn" (click)="back.go(otherwise())">
      <app-icon name="back" [size]="18" />Volver
    </button>
    @if (refreshable()) {
      <button
        type="button"
        class="btn"
        [disabled]="refreshing() || !connection.online()"
        (click)="refresh.emit()"
      >
        <app-icon name="refresh" [size]="18" />{{ refreshing() ? 'Refrescando…' : 'Refrescar' }}
      </button>
    }`,
})
export class DetailBar {
  /** Where it goes without a page before. */
  readonly otherwise = input('/search');
  readonly refreshable = input(false, { transform: booleanAttribute });
  readonly refreshing = input(false);
  readonly refresh = output();
  protected readonly back = inject(Back);
  protected readonly connection = inject(Connection);
}
