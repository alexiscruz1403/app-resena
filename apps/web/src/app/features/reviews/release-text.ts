import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  type OnDestroy,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { type OwnReview, REVIEW_MAX } from '@vynlist/shared';
import { type Base, keyOf, type Outcome, type Target } from '../../core/changes';
import { Reviews } from '../../core/reviews';
import { Sync } from '../../core/sync';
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
      <app-conflict [name]="target().name" [change]="data" (chosen)="resolved()" />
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
    <app-delete-release #dialog [target]="target()" [current]="current()" />
  </section>`,
})
export class ReleaseText implements OnDestroy {
  readonly target = input.required<Target>();
  readonly current = input.required<OwnReview>();

  protected readonly max = REVIEW_MAX;
  readonly #reviews = inject(Reviews);
  readonly #sync = inject(Sync);
  readonly #toasts = inject(Toasts);
  #gone = false;

  /** What is being written stays when the average changes the version, or the page loads again. */
  readonly #saved = computed(() => this.current().body ?? '');
  readonly #key = computed(() => keyOf(this.target()));
  protected readonly body = linkedSignal(() => {
    const saved = this.#saved();
    return this.#reviews.drafts.get(this.#key())?.body ?? saved;
  });
  protected readonly changed = computed(() => this.body().trim() !== this.#saved());
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly conflict = computed(() => this.#sync.conflictOf(this.target()));

  protected async save(): Promise<void> {
    const target = this.target();
    const content = { score: null, body: this.body() };
    this.busy.set(true);
    this.problem.set('');
    try {
      const outcome = await this.#reviews.save(target, this.current(), content);
      if (outcome.status === 'saved' || outcome.status === 'pending') {
        const text = content.body.trim() ? 'Reseña guardada' : 'Borraste el texto';
        this.#toasts.show(`${text}${waits(outcome)}`);
      } else if (this.#gone) this.#left(target, content.body, outcome);
      else if (outcome.status === 'rejected') this.problem.set(outcome.message);
    } finally {
      this.busy.set(false);
    }
  }

  protected resolved(): void {
    this.#reviews.drafts.delete(keyOf(this.target()));
    this.body.set(this.current().body ?? '');
  }

  /** Nobody was looking when it did not work. */
  #left(target: Target, body: string, outcome: Outcome): void {
    if (outcome.status === 'rejected') {
      this.#reviews.drafts.set(keyOf(target), { score: null, body });
      this.#toasts.show(`No guardamos tu reseña de “${target.name}”. ${outcome.message}`);
    } else {
      this.#toasts.show(
        `Tu reseña de “${target.name}” tiene dos versiones. Elegí una en Guardados`,
      );
    }
  }

  /** Leaving the page with something written saves it. */
  ngOnDestroy(): void {
    this.#gone = true;
    if (this.busy() || this.conflict() || !this.changed()) return;
    void this.#saveOnTheWayOut(this.target(), this.current(), this.body());
  }

  async #saveOnTheWayOut(target: Target, before: Base, body: string): Promise<void> {
    const content = { score: null, body };
    const outcome = await this.#reviews.save(target, before, content);
    if (outcome.status !== 'saved' && outcome.status !== 'pending') {
      return this.#left(target, body, outcome);
    }
    const version = outcome.status === 'saved' ? outcome.version : before.version;
    this.#toasts.show(`Guardamos tu reseña de “${target.name}”${waits(outcome)}`, () => {
      void this.#reviews.save(target, { ...content, version }, before);
    });
  }
}

const waits = ({ status }: Outcome) =>
  status === 'pending' ? '. Se envía cuando vuelva la conexión' : '';
