import { Component, inject, input, output, signal, viewChild } from '@angular/core';
import type { OwnReview } from '@vynlist/shared';
import type { Target } from '../../core/changes';
import { Reviews } from '../../core/reviews';
import { Dialog } from '../../shared/dialog';
import { Toasts } from '../../shared/toasts';

/** The text of a record can go without the scores of its songs, which are of other records too. */
@Component({
  selector: 'app-delete-release',
  imports: [Dialog],
  template: `<app-dialog [heading]="'Borrar tu reseña de “' + target().name + '”'">
    <p>Se borra el texto. Los puntajes de sus canciones quedan, salvo que los quites también.</p>
    <p>También se borran sus “me gusta” y sus comentarios. No se puede deshacer.</p>
    <label class="flex min-h-11 items-center gap-3">
      <input
        type="checkbox"
        class="size-5 flex-none accent-primary"
        [checked]="scores()"
        (change)="scores.set($any($event.target).checked)"
      />
      Quitar también los puntajes de sus canciones, en todos los discos
    </label>
    <p class="font-semibold text-error empty:hidden" role="alert">{{ problem() }}</p>
    <div class="flex flex-wrap justify-end gap-2.5">
      <button type="button" class="btn" (click)="close()">Cancelar</button>
      <button type="button" class="btn btn-danger" [disabled]="busy()" (click)="remove()">
        {{ busy() ? 'Borrando…' : 'Borrar' }}
      </button>
    </div>
  </app-dialog>`,
})
export class DeleteRelease {
  readonly target = input.required<Target>();
  readonly current = input.required<Pick<OwnReview, 'version' | 'body' | 'score'>>();
  readonly deleted = output();

  protected readonly scores = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  private readonly dialog = viewChild.required(Dialog);
  readonly #reviews = inject(Reviews);
  readonly #toasts = inject(Toasts);

  open(): void {
    // Without a text, the scores are the only thing to delete.
    this.scores.set(!this.current().body);
    this.problem.set('');
    this.dialog().open();
  }

  protected close(): void {
    this.dialog().close();
  }

  protected async remove(): Promise<void> {
    this.busy.set(true);
    const scores = this.scores();
    const outcome = await this.#reviews.remove(this.target(), this.current(), scores);
    this.busy.set(false);
    if (outcome.status === 'rejected') return this.problem.set(outcome.message);
    this.close();
    // The page has the two versions to choose from.
    if (outcome.status === 'conflict') return;
    const waits = outcome.status === 'pending' ? '. Se envía cuando vuelva la conexión' : '';
    this.#toasts.show(`${scores ? 'Reseña y puntajes borrados' : 'Reseña borrada'}${waits}`);
    this.deleted.emit();
  }
}
