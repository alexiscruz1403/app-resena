import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  type OnDestroy,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { type OwnReview, REVIEW_MAX, type ReviewConflict } from '@vynlist/shared';
import { conflictIn, keyOf, Reviews, type Target } from '../../core/reviews';
import { messageOf } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { Toasts } from '../../shared/toasts';
import { Conflict } from './conflict';
import { DeleteRelease } from './delete-release';

/** What a person wrote about a record. The score comes from its songs. */
@Component({
  selector: 'app-release-text',
  imports: [Conflict, DeleteRelease, Icon, RouterLink],
  template: `<section class="grid max-w-[50rem] gap-3.5">
    <h2 class="title-2"><label for="release-text">Tu reseña del disco</label></h2>
    @if (conflict(); as data) {
      <app-conflict [data]="data" [withScore]="false" [busy]="busy()" (chosen)="resolve($event)" />
    } @else {
      <textarea
        id="release-text"
        class="input text-area"
        rows="4"
        placeholder="¿Qué te dejó?"
        [maxLength]="max"
        [value]="body()"
        (input)="body.set($any($event.target).value)"
      ></textarea>
      <p class="font-semibold text-error empty:hidden" role="alert">{{ problem() }}</p>
      <div class="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          class="btn btn-primary"
          [disabled]="busy() || !changed()"
          (click)="save()"
        >
          {{ busy() ? 'Guardando…' : 'Guardar reseña' }}
        </button>
        @if (current().id; as review) {
          <button type="button" class="btn" (click)="dialog.open()">
            <app-icon name="trash" [size]="18" />Borrar reseña
          </button>
          <a class="link min-h-11 px-2" [routerLink]="['/review', review]">Ver tu reseña</a>
        }
      </div>
    }
    <app-delete-release #dialog [target]="target()" [current]="current()" (stale)="stale.emit()" />
  </section>`,
})
export class ReleaseText implements OnDestroy {
  readonly target = input.required<Target>();
  readonly current = input.required<OwnReview>();
  readonly stale = output();

  protected readonly max = REVIEW_MAX;
  readonly #reviews = inject(Reviews);
  readonly #toasts = inject(Toasts);
  #gone = false;

  /** The average changes the version too, and that must not touch what is being written. */
  readonly #saved = computed(() => this.current().body ?? '');
  protected readonly body = linkedSignal(() => {
    const saved = this.#saved();
    return this.#reviews.drafts.get(keyOf(this.target()))?.body ?? saved;
  });
  protected readonly changed = computed(() => this.body().trim() !== this.#saved());
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly conflict = signal<ReviewConflict | undefined>(undefined);

  protected async save(base: OwnReview = this.current()): Promise<void> {
    const target = this.target();
    const content = { score: null, body: this.body() };
    this.busy.set(true);
    this.problem.set('');
    try {
      await this.#reviews.save(target, base, content);
      this.conflict.set(undefined);
      this.#toasts.show(content.body.trim() ? 'Reseña guardada' : 'Borraste el texto');
    } catch (error) {
      if (this.#gone) this.#keep(target, content.body, error);
      else if (conflictIn(error)) this.conflict.set(conflictIn(error));
      else this.problem.set(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async resolve(mine: boolean): Promise<void> {
    const { current } = this.conflict()!;
    if (mine) return this.save(current);
    this.#reviews.drafts.delete(keyOf(this.target()));
    this.body.set(current.body ?? '');
    this.conflict.set(undefined);
    this.stale.emit();
  }

  #keep(target: Target, body: string, error: unknown): void {
    this.#reviews.drafts.set(keyOf(target), { score: null, body });
    this.#toasts.show(`No guardamos tu reseña de “${target.name}”. ${messageOf(error)}`);
  }

  /** Leaving the page with something written saves it. */
  ngOnDestroy(): void {
    this.#gone = true;
    if (this.busy() || this.conflict() || !this.changed()) return;
    const target = this.target();
    const before = this.current();
    const content = { score: null, body: this.body() };
    this.#reviews.save(target, before, content).then(
      ({ version }) =>
        this.#toasts.show(`Guardamos tu reseña de “${target.name}”`, () => {
          this.#reviews
            .save(target, { ...content, version }, before)
            .catch((error: unknown) => this.#toasts.show(messageOf(error)));
        }),
      (error: unknown) => this.#keep(target, content.body, error),
    );
  }
}
