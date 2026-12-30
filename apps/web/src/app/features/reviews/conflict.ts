import { Component, computed, inject, input, linkedSignal, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatScore, REVIEW_MAX } from '@vinlist/shared';
import type { Outcome } from '../../core/changes';
import type { QueuedChange } from '../../core/database';
import { Sync } from '../../core/sync';
import { formatRecent, pluralize } from '../../shared/text';
import { Toasts } from '../../shared/toasts';

let next = 0;

const KINDS = { recording: 'una canción', release: 'un disco', artist: 'un artista' };
/** Without the name when it is not known, as with a record that is not saved. */
export const calledOf = ({ kind, name }: Pick<QueuedChange, 'kind' | 'name'>): string =>
  name ? `“${name}”` : KINDS[kind];
/** Where it was rated. */
export const linkOf = ({ kind, id, release }: QueuedChange) => ({
  path: kind === 'artist' ? ['/artist', id] : ['/release', kind === 'release' ? id : release],
  query: kind === 'recording' ? { song: id } : {},
});

/** Two devices changed the same thing. Nothing is thrown away until the person chooses (OFF-5). */
@Component({
  selector: 'app-conflict',
  imports: [RouterLink],
  template: `<form
    class="grid gap-4 rounded-base bg-warning p-4 text-on-warning"
    (submit)="$event.preventDefault(); choose()"
  >
    <div class="grid gap-1.5" role="alert">
      <h2 class="title-2 wrap-anywhere">Elegí una versión de {{ called() }}</h2>
      <p>{{ explanation() }}</p>
      @if (!name() && !change().name) {
        <a
          class="inline-flex min-h-11 items-center font-semibold underline"
          [routerLink]="link().path"
          [queryParams]="link().query"
          >Ver de qué se trata</a
        >
      }
    </div>
    <fieldset class="grid gap-2.5">
      <legend class="sr-only">Versión</legend>
      @for (option of options(); track option.mine) {
        <label
          class="grid cursor-pointer grid-cols-[1.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 rounded-base bg-surface p-3.5 text-ink outline-2 -outline-offset-2 outline-transparent has-checked:outline-primary has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary"
        >
          <input
            type="radio"
            class="size-5 accent-primary outline-none"
            [name]="group"
            [checked]="mine() === option.mine"
            (change)="mine.set(option.mine)"
          />
          <span class="wrap-anywhere">
            <b class="block font-semibold">{{ option.where }}</b>
            <small class="block text-[0.875rem] text-ink-2">{{ option.date }}</small>
          </span>
          @if (withScore()) {
            <b
              class="text-right leading-none tabular-nums"
              [class]="option.score ? 'text-[2rem]' : 'text-[0.9375rem]'"
              >{{ option.score ?? 'Sin puntaje' }}</b
            >
          }
          <span
            class="col-start-2 col-end-[-1] max-h-32 overflow-y-auto whitespace-pre-line wrap-anywhere"
            >{{ option.body ? '“' + option.body + '”' : 'Sin comentario' }}</span
          >
          @if (option.releases.length) {
            <span class="col-start-2 col-end-[-1] grid gap-0.5 text-[0.875rem] text-ink-2">
              @for (release of option.releases; track $index) {
                <span class="wrap-anywhere"
                  >{{ release.title }}:
                  <b class="font-semibold tabular-nums text-ink">{{ release.score }}</b></span
                >
              }
            </span>
          }
        </label>
      }
    </fieldset>
    @if (twoBodies()) {
      <label class="flex min-h-11 items-center gap-3">
        <input
          type="checkbox"
          class="size-5 flex-none accent-primary"
          [checked]="both()"
          [disabled]="tooLong()"
          (change)="both.set($any($event.target).checked)"
        />
        <span
          >Conservar los dos comentarios, uno debajo del otro
          @if (tooLong()) {
            <small class="block text-[0.875rem]"
              >Juntos pasan los {{ max }} caracteres. Copiá el que no elijas si lo querés
              guardar.</small
            >
          }
        </span>
      </label>
    }
    <button class="btn btn-primary justify-self-start" [disabled]="busy()">
      {{ busy() ? 'Guardando…' : 'Usar esta versión' }}
    </button>
  </form>`,
})
export class Conflict {
  readonly change = input.required<QueuedChange>();
  /** The page that has it on the screen knows how it is called. */
  readonly name = input('');
  readonly chosen = output();
  readonly #sync = inject(Sync);
  readonly #toasts = inject(Toasts);

  protected readonly group = `version-${next++}`;
  protected readonly called = computed(() =>
    calledOf({ ...this.change(), name: this.name() || this.change().name }),
  );
  protected readonly link = computed(() => linkOf(this.change()));
  protected readonly max = REVIEW_MAX;
  protected readonly mine = linkedSignal({
    source: () => this.change().opId,
    computation: () => true,
  });
  protected readonly both = linkedSignal({
    source: () => this.change().opId,
    computation: () => false,
  });
  protected readonly busy = signal(false);
  /** Of a record, the score is an average and there is nothing to choose. */
  protected readonly withScore = computed(() => this.change().kind !== 'release');
  readonly #data = computed(() => this.change().conflict!);

  protected readonly explanation = computed(() => {
    const count = this.#data().releases.length;
    const start = 'La cambiaste en dos dispositivos. No se pierde ninguna hasta que elijas.';
    return count > 1
      ? `${start} La canción está en ${pluralize(count, 'disco', 'discos')} y lo que elijas vale en todos.`
      : start;
  });
  protected readonly options = computed(() => {
    const { at } = this.change();
    const { current, sent, changedAt, releases } = this.#data();
    const option = (mine: boolean) => {
      const { score, body } = mine ? sent : current;
      const when = mine ? at : changedAt;
      return {
        mine,
        where: mine ? 'En este dispositivo' : 'En otro dispositivo',
        date: when ? capital(formatRecent(when)) : '',
        score: score === null ? null : formatScore(score),
        body,
        releases: releases.map((release) => {
          const left = mine ? release.sent : release.current;
          return {
            title: release.title ?? 'Disco sin título',
            score: left === null ? 'sin puntaje' : formatScore(left),
          };
        }),
      };
    };
    return [option(true), option(false)];
  });
  protected readonly twoBodies = computed(() => {
    const { current, sent } = this.#data();
    return !!current.body && !!sent.body && current.body !== sent.body;
  });
  protected readonly tooLong = computed(() => {
    const { current, sent } = this.#data();
    return (current.body?.length ?? 0) + (sent.body?.length ?? 0) + 2 > REVIEW_MAX;
  });

  protected async choose(): Promise<void> {
    const change = this.change();
    const { current, sent } = this.#data();
    const mine = this.mine();
    const called = this.called();
    const [chosen, other] = mine ? [sent, current] : [current, sent];
    this.busy.set(true);
    try {
      const outcome = await this.#sync.choose(change, mine, this.both());
      this.#toasts.show(
        change.kind === 'release' || chosen.score === null
          ? `Elegiste una versión de ${called}`
          : `${called.charAt(0).toUpperCase()}${called.slice(1)} quedó en ${formatScore(chosen.score)}`,
        this.#undo(change, { ...chosen, version: versionOf(outcome, current.version) }, other),
      );
      this.chosen.emit();
    } finally {
      this.busy.set(false);
    }
  }

  #undo(
    change: QueuedChange,
    now: { score: number | null; body: string | null; version: number },
    other: { score: number | null; body: string | null },
  ) {
    return () => void this.#sync.save(change, now, other);
  }
}

const versionOf = (outcome: Outcome, before: number) =>
  outcome.status === 'saved' ? outcome.version : before;
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
