import { Component, computed, input } from '@angular/core';
import { formatScore, SCORE_MAX, SCORE_MIN } from '@vynlist/shared';

/** From the edge to the label, in the units of the drawing. */
const OUTER = 184;
const ROOM = 106;

/**
 * A record with a groove for each song: the longer it is drawn, the higher the score. The same is
 * written in the list of songs, so here a sentence is enough.
 */
@Component({
  selector: 'app-vinyl',
  host: { class: 'block' },
  styles: `
    :host {
      position: relative;
      width: min(22rem, 100%);
      aspect-ratio: 1;
      justify-self: center;
      /* The corners of the drawing would make the page wider while it spins. */
      overflow: clip;
      border-radius: 50%;
      container-type: inline-size;
    }
    svg {
      width: 100%;
      height: 100%;
      overflow: visible;
    }
    circle {
      fill: none;
    }
    .base {
      fill: var(--color-plate);
      stroke: var(--color-line);
    }
    .label {
      fill: var(--color-primary);
    }
    .groove {
      stroke: var(--color-groove);
    }
    .arc {
      stroke: var(--color-graphic);
      stroke-dasharray: calc(var(--share) * 100px) 100px;
      stroke-linecap: round;
      transform: rotate(-90deg);
      transform-origin: 200px 200px;
      transition: stroke-dasharray 420ms var(--ease-out);
    }
    .current .groove {
      stroke: var(--color-border);
    }
    .current .arc {
      stroke: var(--color-ink);
    }
    .center {
      position: absolute;
      inset: 0;
      display: grid;
      place-content: center;
      justify-items: center;
      color: var(--color-on-primary);
      text-align: center;
    }
    .center b {
      font-size: clamp(2.25rem, 17cqi, 5rem);
    }
    small {
      font-size: 0.8125rem;
      font-weight: 600;
      line-height: 1.35;
    }
    small + small {
      font-weight: 500;
    }
    @container (width < 23rem) {
      small {
        font-size: 0.75rem;
      }
    }
    @container (width < 19rem) {
      small {
        display: none;
      }
    }
    @media (width >= 700px) {
      :host {
        width: 100%;
        max-width: 31rem;
      }
    }
    @media (prefers-reduced-motion: no-preference) {
      svg {
        animation: spin 1100ms var(--ease-out) backwards;
      }
      .arc {
        animation: draw 900ms var(--ease-out) backwards;
        animation-delay: calc(var(--i) * 32ms);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .arc {
        transition: none;
      }
    }
    @keyframes spin {
      from {
        transform: rotate(-70deg);
      }
    }
    @keyframes draw {
      from {
        stroke-dasharray: 0 100px;
      }
    }
  `,
  template: `<svg viewBox="0 0 400 400" role="img" [attr.aria-label]="description()">
      <circle class="base" cx="200" cy="200" r="196" />
      @for (ring of rings(); track $index) {
        <g [class.current]="$index === current()">
          <circle
            class="groove"
            cx="200"
            cy="200"
            [attr.r]="ring.radius"
            [attr.stroke-width]="width()"
          />
          @if (ring.share !== null) {
            <circle
              class="arc"
              cx="200"
              cy="200"
              pathLength="100"
              [attr.r]="ring.radius"
              [attr.stroke-width]="width()"
              [style.--share]="ring.share"
              [style.--i]="delay($index)"
            />
          }
        </g>
      }
      <circle class="label" cx="200" cy="200" r="70" />
    </svg>
    <span class="center" aria-hidden="true">
      <b class="score">{{ text() ?? '–' }}</b>
      <small>Tu puntaje</small>
      <small>{{ note() }}</small>
    </span>`,
})
export class Vinyl {
  readonly name = input.required<string>();
  /** One for each song, in order. */
  readonly scores = input.required<(number | null)[]>();
  /** Undefined while it loads. */
  readonly score = input<number | null>();
  /** How many songs have a score. */
  readonly progress = input('');
  /** The place of the song that is being rated. */
  readonly current = input<number>();

  readonly #gap = computed(() => Math.min(13, ROOM / Math.max(1, this.scores().length)));
  protected readonly width = computed(() => Math.min(8, this.#gap() * 0.62));
  protected readonly rings = computed(() =>
    this.scores().map((score, i) => ({
      radius: OUTER - i * this.#gap(),
      // The lowest score is a dot, not nothing.
      share: score === null ? null : (score - SCORE_MIN) / (SCORE_MAX - SCORE_MIN),
    })),
  );
  protected readonly text = computed(() => {
    const score = this.score();
    return score === null || score === undefined ? undefined : formatScore(score);
  });
  /** What fits in the label. */
  protected readonly note = computed(() => {
    const total = this.scores().length;
    const rated = this.scores().filter((score) => score !== null).length;
    if (!rated) return 'Sin puntuar';
    return rated === total ? this.progress() : `Parcial: ${rated} de ${total}`;
  });
  protected readonly description = computed(() => {
    const text = this.text();
    return text
      ? `${this.name()}: tu puntaje es ${text}, ${this.progress()}`
      : `${this.name()}: sin puntuar`;
  });
  /** A record with many songs does not take longer to draw. */
  protected readonly delay = (index: number) => Math.min(index, 14);
}
