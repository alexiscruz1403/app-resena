import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  type OnDestroy,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatScore, type OwnReview, REVIEW_MAX } from '@vynlist/shared';
import {
  type Base,
  type Content,
  keyOf,
  type Outcome,
  sameContent,
  type Target,
} from '../../core/changes';
import { Reviews } from '../../core/reviews';
import { Sync } from '../../core/sync';
import { Icon } from '../../shared/icon';
import { Toasts } from '../../shared/toasts';
import { Conflict } from './conflict';
import { HoldButton } from './hold-button';
import { Ruler, START } from './ruler';

let next = 0;

/** Score and comment of a song or an artist. On the side of a record, in its page or in a sheet. */
@Component({
  selector: 'app-rating-card',
  imports: [Conflict, HoldButton, Icon, RouterLink, Ruler],
  host: { class: 'block overflow-hidden bg-surface', '[class.rounded-base]': '!closable()' },
  template: `<div class="rating-head grid gap-3 bg-hero px-4.5 py-4 text-on-violet">
      <header class="flex min-h-11 items-center gap-3">
        <div class="min-w-0 flex-1">
          <h2 class="title-2 wrap-anywhere">{{ heading() }}</h2>
          <p class="text-[0.875rem] text-muted">{{ detail() }}</p>
        </div>
        @if (closable()) {
          <button
            type="button"
            class="btn w-11 bg-highlight px-0"
            aria-label="Cerrar"
            (click)="closed.emit()"
          >
            <app-icon name="close" />
          </button>
        }
      </header>
      <output
        class="block text-center text-[4.75rem] leading-none font-bold tracking-[-0.04em] tabular-nums"
        [class.text-muted]="score() === null"
        aria-live="off"
        >{{ score() === null ? '–' : format(score()!) }}</output
      >
      <app-ruler [label]="'Puntaje de ' + target().name" [(value)]="score" />
      <div class="flex items-center justify-between gap-2 text-center">
        <button
          type="button"
          class="btn w-11 bg-highlight px-0"
          aria-label="Bajar 0.1"
          (click)="step(-0.1)"
        >
          <app-icon name="minus" />
        </button>
        <small class="text-[0.875rem] text-muted">Arrastrá la regla o ajustá de a 0.1</small>
        <button
          type="button"
          class="btn w-11 bg-highlight px-0"
          aria-label="Subir 0.1"
          (click)="step(0.1)"
        >
          <app-icon name="plus" />
        </button>
      </div>
    </div>
    <div class="grid gap-3.5 px-4.5 pt-4 pb-4.5">
      @if (conflict(); as data) {
        <app-conflict [name]="target().name" [change]="data" (chosen)="resolved()" />
      } @else {
        @if (alsoIn().length) {
          <p class="text-[0.9375rem] text-ink-2 wrap-anywhere">{{ elsewhere() }}</p>
        }
        <div class="grid gap-1.5">
          <label class="font-semibold" [for]="id">Comentario</label>
          <textarea
            class="input text-area"
            rows="2"
            placeholder="Opcional"
            [id]="id"
            [maxLength]="max"
            [value]="body()"
            (input)="body.set($any($event.target).value)"
          ></textarea>
        </div>
        <p class="font-semibold text-error empty:hidden" role="alert">{{ problem() }}</p>
        <div class="flex gap-2.5">
          @if (current().score !== null) {
            <button appHold class="flex-auto px-3" [disabled]="busy()" (held)="clear()">
              Mantené: borrar
            </button>
          }
          <button
            type="button"
            class="btn btn-primary flex-auto px-3"
            [disabled]="busy()"
            (click)="save()"
          >
            {{ busy() ? 'Guardando…' : hasNext() ? 'Guardar y seguir' : 'Guardar' }}
          </button>
        </div>
        @if (current().id; as review) {
          <a class="link justify-self-start" [routerLink]="['/review', review]">Ver tu reseña</a>
        }
      }
    </div>`,
})
export class RatingCard implements OnDestroy {
  readonly heading = input.required<string>();
  readonly detail = input.required<string>();
  readonly target = input.required<Target>();
  readonly current = input.required<OwnReview>();
  readonly alsoIn = input<string[]>([]);
  readonly hasNext = input(false);
  /** In a sheet: closing it is a way of not saving. */
  readonly closable = input(false);
  readonly closed = output();
  /** Saved with the button, so the page can go on with the next song. */
  readonly done = output();

  protected readonly id = `comment-${next++}`;
  protected readonly max = REVIEW_MAX;
  protected readonly format = formatScore;
  readonly #reviews = inject(Reviews);
  readonly #sync = inject(Sync);
  readonly #toasts = inject(Toasts);
  private readonly ruler = viewChild.required(Ruler);
  #gone = false;

  /**
   * Starts again with another song, or when this one is saved. A new version of the same thing, as
   * when a change gets to the server, does not touch what is being written.
   */
  readonly #start = computed(
    () => {
      const target = this.target();
      const { score, body } = this.current();
      const draft = this.#reviews.drafts.get(keyOf(target));
      const key = JSON.stringify([keyOf(target), score, body]);
      return { key, ...(draft ?? { score, body }) };
    },
    { equal: (a, b) => a.key === b.key },
  );
  protected readonly score = linkedSignal(() => this.#start().score);
  protected readonly body = linkedSignal(() => this.#start().body ?? '');
  protected readonly problem = linkedSignal(() => (this.#start(), ''));
  protected readonly conflict = computed(() => this.#sync.conflictOf(this.target()));
  protected readonly busy = signal(false);
  protected readonly elsewhere = computed(() => {
    const names = this.alsoIn().map((title) => `“${title}”`);
    const shown = names.slice(0, 3).join(', ');
    const rest = names.length - 3;
    return `También está en ${shown}${rest > 0 ? ` y ${rest} más` : ''}, con el mismo puntaje.`;
  });

  focus(): void {
    this.ruler().focus();
  }

  /** What was changed and not saved yet. */
  draft(): Content | undefined {
    const draft = { score: this.score(), body: this.body() };
    return sameContent(this.target(), draft, this.current()) ? undefined : draft;
  }

  protected step(change: number): void {
    this.ruler().set((this.score() ?? START) + change);
  }

  protected async save(): Promise<void> {
    const content = { score: this.score(), body: this.body().trim() || null };
    if (content.score === null && !content.body && !this.current().id) {
      this.problem.set('Mové la regla para elegir un puntaje.');
      this.ruler().focus();
      return;
    }
    if (!this.draft() || (await this.#send(content))) this.done.emit();
  }

  protected async clear(): Promise<void> {
    const target = this.target();
    const before = this.current();
    const base = await this.#send({ score: null, body: before.body }, true);
    if (!base) return;
    this.#toasts.show(`Quitaste el puntaje de “${target.name}”`, () =>
      this.#undo(target, base, before),
    );
    if (this.closable()) this.closed.emit();
  }

  /** The page shows what was chosen, also when it was already there. */
  protected resolved(): void {
    this.#reviews.drafts.delete(keyOf(this.target()));
    const { score, body } = this.current();
    this.score.set(score);
    this.body.set(body ?? '');
  }

  /** What is there now, to go on or to undo it. Undefined when it could not be saved. */
  async #send(content: Content, quiet = false): Promise<Base | undefined> {
    if (this.busy()) return undefined;
    const target = this.target();
    const before = this.current();
    this.busy.set(true);
    this.problem.set('');
    try {
      const outcome = await this.#reviews.save(target, before, content);
      if (outcome.status === 'saved' || outcome.status === 'pending') {
        if (!quiet) this.#toasts.show(this.#message(target, before, content, outcome));
        return baseOf(content, outcome, before);
      }
      // The person is already somewhere else.
      if (this.#gone || keyOf(this.target()) !== keyOf(target))
        this.#left(target, content, outcome);
      else if (outcome.status === 'rejected') this.problem.set(outcome.message);
      return undefined;
    } finally {
      this.busy.set(false);
    }
  }

  #message(target: Target, before: Content, { score, body }: Content, outcome: Outcome): string {
    const waits = outcome.status === 'pending' ? '. Se envía cuando vuelva la conexión' : '';
    if (score === null && body === null) return `Borraste tu reseña de “${target.name}”${waits}`;
    if (score === null || score === before.score) return `Comentario guardado${waits}`;
    const everywhere = this.alsoIn().length ? '. Vale en todos sus discos' : '';
    return `“${target.name}”: ${formatScore(score)}${waits || everywhere}`;
  }

  /**
   * Going to another song or page with something changed saves it, and offers to undo it. If it
   * fails, the draft waits for the person to come back.
   */
  async flush(): Promise<void> {
    const content = untracked(() => (this.busy() || this.conflict() ? undefined : this.draft()));
    if (!content) return;
    const target = untracked(this.target);
    const before = untracked(this.current);
    const outcome = await this.#reviews.save(target, before, content);
    if (outcome.status === 'saved' || outcome.status === 'pending') {
      this.#toasts.show(this.#message(target, before, content, outcome), () =>
        this.#undo(target, baseOf(content, outcome, before), before),
      );
    } else this.#left(target, content, outcome);
  }

  /** Nobody was looking when it did not work. */
  #left(target: Target, content: Content, outcome: Outcome): void {
    if (outcome.status === 'rejected') {
      this.#reviews.drafts.set(keyOf(target), content);
      this.#toasts.show(`No guardamos “${target.name}”. ${outcome.message}`);
    } else {
      this.#toasts.show(`“${target.name}” tiene dos versiones. Elegí una en Guardados`);
    }
  }

  async #undo(target: Target, base: Base, before: Content): Promise<void> {
    const outcome = await this.#reviews.save(target, base, before);
    if (outcome.status === 'rejected') this.#toasts.show(outcome.message);
  }

  ngOnDestroy(): void {
    this.#gone = true;
    if (!this.closable()) void this.flush();
  }
}

const baseOf = ({ score, body }: Content, outcome: Outcome, before: Base): Base => ({
  score,
  body,
  version: outcome.status === 'saved' ? outcome.version : before.version,
});
