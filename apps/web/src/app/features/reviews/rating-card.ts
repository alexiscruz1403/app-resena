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
import { formatScore, type OwnReview, REVIEW_MAX, type ReviewConflict } from '@vynlist/shared';
import {
  conflictIn,
  type Content,
  keyOf,
  Reviews,
  sameContent,
  type Target,
} from '../../core/reviews';
import { messageOf } from '../../shared/forms';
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
        <app-conflict [data]="data" [busy]="busy()" (chosen)="resolve($event)" />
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
  /** The review on the server is not the one on the page. */
  readonly stale = output();

  protected readonly id = `comment-${next++}`;
  protected readonly max = REVIEW_MAX;
  protected readonly format = formatScore;
  readonly #reviews = inject(Reviews);
  readonly #toasts = inject(Toasts);
  private readonly ruler = viewChild.required(Ruler);
  #gone = false;

  /** Starts again with another song, or when this one is saved. */
  readonly #start = computed(
    () => {
      const target = this.target();
      const { version, score, body } = this.current();
      const draft = this.#reviews.drafts.get(keyOf(target));
      return { key: `${keyOf(target)} ${version}`, ...(draft ?? { score, body }) };
    },
    { equal: (a, b) => a.key === b.key },
  );
  protected readonly score = linkedSignal(() => this.#start().score);
  protected readonly body = linkedSignal(() => this.#start().body ?? '');
  protected readonly problem = linkedSignal(() => (this.#start(), ''));
  protected readonly conflict = linkedSignal<ReviewConflict | undefined>(
    () => (this.#start(), undefined),
  );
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
    const saved = await this.#send({ score: null, body: before.body }, true);
    if (!saved) return;
    this.#toasts.show(`Quitaste el puntaje de “${target.name}”`, () =>
      this.#undo(target, { ...before, version: saved.version, score: null }, before),
    );
    if (this.closable()) this.closed.emit();
  }

  protected async resolve(mine: boolean): Promise<void> {
    const { current, sent } = this.conflict()!;
    if (mine) {
      await this.#send(sent, false, current);
    } else {
      this.#reviews.drafts.delete(keyOf(this.target()));
      this.score.set(current.score);
      this.body.set(current.body ?? '');
      this.conflict.set(undefined);
      this.stale.emit();
    }
  }

  async #send(content: Content, quiet = false, base: OwnReview = this.current()) {
    if (this.busy()) return undefined;
    const target = this.target();
    this.busy.set(true);
    this.problem.set('');
    try {
      const saved = await this.#reviews.save(target, base, content);
      if (!quiet) this.#toasts.show(this.#message(target, base, content));
      return saved;
    } catch (error) {
      const conflict = conflictIn(error);
      // The person is already somewhere else.
      if (this.#gone || keyOf(this.target()) !== keyOf(target)) this.#keep(target, content, error);
      else if (conflict) this.conflict.set(conflict);
      else this.problem.set(messageOf(error));
      return undefined;
    } finally {
      this.busy.set(false);
    }
  }

  #message(target: Target, before: Content, { score, body }: Content): string {
    if (score === null && body === null) return `Borraste tu reseña de “${target.name}”`;
    if (score === null || score === before.score) return 'Comentario guardado';
    const everywhere = this.alsoIn().length ? '. Vale en todos sus discos' : '';
    return `“${target.name}”: ${formatScore(score)}${everywhere}`;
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
    try {
      const saved = await this.#reviews.save(target, before, content);
      this.#toasts.show(this.#message(target, before, content), () =>
        this.#undo(target, { ...content, version: saved.version }, before),
      );
    } catch (error) {
      this.#keep(target, content, error);
    }
  }

  #keep(target: Target, content: Content, error: unknown): void {
    this.#reviews.drafts.set(keyOf(target), content);
    this.#toasts.show(`No guardamos “${target.name}”. ${messageOf(error)}`);
  }

  async #undo(target: Target, base: Content & { version: number }, before: Content) {
    try {
      await this.#reviews.save(target, base, before);
    } catch (error) {
      this.#toasts.show(messageOf(error));
    }
  }

  ngOnDestroy(): void {
    this.#gone = true;
    if (!this.closable()) void this.flush();
  }
}
