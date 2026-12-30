import { Component, computed, input } from '@angular/core';
import { formatScore } from '@vynlist/shared';

/** A big number of the top of a page, with what it is below. */
@Component({
  selector: 'app-my-score',
  host: { class: 'grid content-start justify-items-start' },
  template: `<span
      class="score text-[3.5rem] tracking-[-0.045em]"
      [class]="!text() ? 'text-ink-2' : group() ? 'text-accent' : 'text-primary-text'"
    >
      <span [attr.aria-hidden]="text() ? null : true">{{ text() ?? '–' }}</span>
      @if (!text()) {
        <span class="sr-only">{{ empty() }}</span>
      }
    </span>
    <b class="mt-1.5">{{ name() }}</b>
    <span class="text-[0.9375rem] text-ink-2">{{ detail() }}</span>`,
})
export class MyScore {
  readonly name = input.required<string>();
  readonly detail = input.required<string>();
  /** What a screen reader says without a score. */
  readonly empty = input('Sin puntuar');
  /** Undefined while it loads. */
  readonly score = input.required<number | null | undefined>();
  /** What everybody thinks, in another color. */
  readonly group = input(false);
  protected readonly text = computed(() => {
    const score = this.score();
    return score === null || score === undefined ? undefined : formatScore(score);
  });
}
