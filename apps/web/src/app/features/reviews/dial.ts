import {
  Component,
  computed,
  type ElementRef,
  input,
  model,
  signal,
  viewChild,
} from '@angular/core';
import { formatScore, SCORE_MAX, SCORE_MIN } from '@vinlist/shared';

const MIN = SCORE_MIN * 10;
const MAX = SCORE_MAX * 10;
/** Degrees between the lowest and the highest score. The gap is at the bottom. */
const TURN = 270;
/** Where the knob is before there is a score. */
export const START = 7;
/** Pixels that a finger moves without meaning to turn. */
const STILL = 5;

const bounded = (tenths: number) => Math.min(MAX, Math.max(MIN, tenths));
const shareOf = (value: number) => (value * 10 - MIN) / (MAX - MIN);

/**
 * It turns with the finger, from wherever it is grabbed, and never jumps from one end to the other.
 * A press on the scale goes to that score. For the keyboard and screen readers it is a native range.
 */
@Component({
  selector: 'app-dial',
  host: { class: 'block' },
  styles: `
    .dial {
      position: relative;
      width: min(18.5rem, 100%);
      aspect-ratio: 1;
      margin: 0 auto -1.75rem;
      border-radius: 50%;
      cursor: grab;
      touch-action: none;
      user-select: none;
      -webkit-user-select: none;
    }
    .dial:has(input:focus-visible) {
      outline: 3px solid var(--color-primary-text);
      outline-offset: -4px;
    }
    svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      transform: rotate(135deg);
    }
    circle {
      fill: none;
      stroke: var(--color-groove);
      stroke-dasharray: 270 360;
      stroke-linecap: round;
      stroke-width: 11;
    }
    .arc {
      stroke: var(--color-graphic);
      stroke-dasharray: calc(var(--share) * 270px) 360px;
      transition: stroke-dasharray 260ms var(--ease-out);
    }
    .number {
      position: absolute;
      color: var(--color-ink-2);
      font-size: 0.9375rem;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      translate: -50% -50%;
    }
    .knob {
      position: absolute;
      inset: 23.5%;
      border-radius: 50%;
      background: conic-gradient(
        from 20deg in oklab,
        var(--disc-2),
        var(--disc-1) 14%,
        var(--color-surface) 26%,
        var(--disc-1) 38%,
        var(--disc-2) 50%,
        var(--disc-1) 64%,
        var(--color-surface) 76%,
        var(--disc-1) 88%,
        var(--disc-2)
      );
      box-shadow:
        var(--glass-edge),
        0 18px 34px -14px oklch(0.1 0.08 310 / 0.8);
      transform: rotate(calc(-135deg + var(--share) * 270deg));
      transition: transform 260ms var(--ease-out);
    }
    .knob::before {
      position: absolute;
      inset: 11%;
      border-radius: 50%;
      background: var(--color-surface);
      box-shadow: inset 0 0 0 1px var(--color-line);
      content: '';
    }
    .knob::after {
      position: absolute;
      top: 1.5%;
      left: 50%;
      width: 5px;
      height: 11%;
      margin-left: -2.5px;
      border-radius: 3px;
      background: var(--color-accent);
      content: '';
    }
    .value {
      position: absolute;
      inset: 0;
      display: grid;
      place-items: center;
      pointer-events: none;
    }
    input {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      opacity: 0;
      pointer-events: none;
    }
    .turning {
      cursor: grabbing;
    }
    .turning :is(.arc, .knob) {
      transition: none;
    }
    @media (width >= 1000px) and (width < 1240px) {
      .dial {
        width: min(16rem, 100%);
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .arc,
      .knob {
        transition: none;
      }
    }
  `,
  template: `<div
    #face
    class="dial"
    [class.turning]="turning()"
    [style.--share]="share()"
    (pointerdown)="grab($event)"
    (pointermove)="turn($event)"
    (pointerup)="release($event)"
    (pointercancel)="release($event)"
  >
    <div aria-hidden="true">
      @for (mark of marks; track mark.text) {
        <span class="number" [style.left.%]="mark.x" [style.top.%]="mark.y">{{ mark.text }}</span>
      }
      <svg viewBox="0 0 200 200">
        <circle cx="100" cy="100" r="72" pathLength="360" />
        @if (value() !== null) {
          <circle class="arc" cx="100" cy="100" r="72" pathLength="360" />
        }
      </svg>
      <div class="knob"></div>
    </div>
    <div class="value"><ng-content /></div>
    <input
      #range
      type="range"
      [min]="min"
      [max]="max"
      step="1"
      [value]="tenths()"
      [attr.aria-label]="label()"
      [attr.aria-valuetext]="value() === null ? 'Sin puntuar' : format(value()!)"
      (input)="typed()"
    />
  </div>`,
})
export class Dial {
  readonly value = model<number | null>(null);
  readonly label = input.required<string>();

  protected readonly min = MIN;
  protected readonly max = MAX;
  protected readonly format = formatScore;
  protected readonly marks = Array.from({ length: SCORE_MAX - SCORE_MIN + 1 }, (_, i) => {
    const angle = ((-225 + (i / (SCORE_MAX - SCORE_MIN)) * TURN) * Math.PI) / 180;
    return { text: i + SCORE_MIN, x: 50 + 45.5 * Math.cos(angle), y: 50 + 45.5 * Math.sin(angle) };
  });
  protected readonly tenths = computed(() => Math.round((this.value() ?? START) * 10));
  protected readonly share = computed(() => shareOf(this.value() ?? START));
  protected readonly turning = signal(false);

  private readonly face = viewChild.required<ElementRef<HTMLElement>>('face');
  private readonly range = viewChild.required<ElementRef<HTMLInputElement>>('range');
  /** `at` is where the knob would be without rounding, in tenths. */
  #grabbed: { x: number; y: number; angle: number; at: number } | undefined;

  focus(): void {
    this.range().nativeElement.focus({ preventScroll: true });
  }

  set(value: number): void {
    this.value.set(bounded(Math.round(value * 10)) / 10);
  }

  protected typed(): void {
    this.set(Number(this.range().nativeElement.value) / 10);
  }

  protected grab(event: PointerEvent): void {
    if (event.button || this.#grabbed) return;
    this.face().nativeElement.setPointerCapture(event.pointerId);
    const { angle } = this.#place(event);
    this.#grabbed = { x: event.clientX, y: event.clientY, angle, at: this.tenths() };
    event.preventDefault();
    this.focus();
  }

  protected turn(event: PointerEvent): void {
    const grabbed = this.#grabbed;
    if (!grabbed) return;
    if (!this.turning()) {
      if (Math.hypot(event.clientX - grabbed.x, event.clientY - grabbed.y) < STILL) return;
      this.turning.set(true);
    }
    const { angle } = this.#place(event);
    // The short way: going over the gap is one degree more, not 359 less.
    const change = ((angle - grabbed.angle + 540) % 360) - 180;
    grabbed.angle = angle;
    // It stops at the ends, and turning back moves it at once.
    grabbed.at = bounded(grabbed.at + (change / TURN) * (MAX - MIN));
    this.value.set(Math.round(grabbed.at) / 10);
  }

  protected release(event: PointerEvent): void {
    if (!this.#grabbed) return;
    const pressed = !this.turning() && event.type === 'pointerup';
    this.#grabbed = undefined;
    this.turning.set(false);
    if (!pressed) return;
    const { angle, distance } = this.#place(event);
    // On the knob itself there is no score to go to.
    if (distance < 0.27) return;
    const from = (angle + 225) % 360;
    const degrees = from <= TURN ? from : from > (TURN + 360) / 2 ? 0 : TURN;
    this.set((MIN + (degrees / TURN) * (MAX - MIN)) / 10);
  }

  /** Degrees, and how far from the center: 0.5 is the edge. */
  #place(event: PointerEvent): { angle: number; distance: number } {
    const box = this.face().nativeElement.getBoundingClientRect();
    const x = event.clientX - box.left - box.width / 2;
    const y = event.clientY - box.top - box.height / 2;
    return {
      angle: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360,
      distance: Math.hypot(x, y) / box.width,
    };
  }
}
