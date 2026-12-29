import { Component, input, output } from '@angular/core';
import { formatScore, type ReviewConflict } from '@vynlist/shared';

/** The person decides which one stays: nothing is thrown away without asking. */
@Component({
  selector: 'app-conflict',
  template: `<div role="alert" class="grid gap-3 rounded-base bg-warning p-4 text-on-warning">
    <p>
      <b class="block font-semibold">{{ data().message }}</b> Elegí cuál se queda.
    </p>
    @for (option of options(); track option.mine) {
      <div class="grid gap-1 rounded-base bg-surface p-3 text-ink">
        <span class="text-[0.875rem] text-ink-2">{{ option.name }}</span>
        @if (option.score) {
          <b class="text-[1.5rem] leading-none tabular-nums">{{ option.score }}</b>
        }
        <p class="max-h-32 overflow-y-auto whitespace-pre-line wrap-anywhere">
          {{ option.body ?? 'Sin comentario' }}
        </p>
        <button
          type="button"
          class="btn mt-1 justify-self-start"
          [disabled]="busy()"
          (click)="chosen.emit(option.mine)"
        >
          Dejar esta
        </button>
      </div>
    }
  </div>`,
})
export class Conflict {
  readonly data = input.required<ReviewConflict>();
  /** Of a record, the score is an average and there is nothing to choose. */
  readonly withScore = input(true);
  readonly busy = input(false);
  /** True for what was written here. */
  readonly chosen = output<boolean>();

  protected options() {
    const { current, sent } = this.data();
    const text = (score: number | null) =>
      this.withScore() ? (score === null ? 'Sin puntaje' : formatScore(score)) : '';
    return [
      { mine: true, name: 'La que escribiste acá', body: sent.body, score: text(sent.score) },
      { mine: false, name: 'La que ya estaba', body: current.body, score: text(current.score) },
    ];
  }
}
