import {
  Component,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  input,
  model,
  untracked,
  viewChild,
} from '@angular/core';
import { formatScore, SCORE_MAX, SCORE_MIN } from '@vynlist/shared';
import { mediaQuery, REDUCED_MOTION } from '../../shared/media';

/** Pixels between two tenths. */
const STEP = 12;
const MIN = SCORE_MIN * 10;
const MAX = SCORE_MAX * 10;
const END = -(MAX - MIN) * STEP;
/** Where the needle is before there is a score. */
export const START = 7;
/** How fast the spring settles, without bouncing. */
const SPRING = 16;

const clamp = (x: number) => Math.min(0, Math.max(END, Math.round(x / STEP) * STEP));
/** Past an end, the tape follows the finger less and less. */
const resist = (past: number) => (past * 90) / (past * 0.55 + 160);

/**
 * The tape follows the finger. When released it keeps its impulse, and a spring leaves it in an
 * exact tenth. For the keyboard and screen readers it is a native range.
 */
@Component({
  selector: 'app-ruler',
  host: { class: 'block' },
  template: `<div
    #strip
    class="ruler"
    (pointerdown)="grab($event)"
    (pointermove)="drag($event)"
    (pointerup)="release($event)"
    (pointercancel)="release($event)"
  >
    <div #tape class="ruler-tape" aria-hidden="true">
      @for (mark of marks; track $index) {
        <i [class]="mark.size">
          @if (mark.text) {
            <b>{{ mark.text }}</b>
          }
        </i>
      }
    </div>
    <span class="ruler-needle"></span>
    <input
      #range
      type="range"
      [min]="min"
      [max]="max"
      step="1"
      [value]="tenths(value())"
      [attr.aria-label]="label()"
      [attr.aria-valuetext]="value() === null ? 'Sin puntuar' : format(value()!)"
      (input)="typed()"
    />
  </div>`,
})
export class Ruler {
  readonly value = model<number | null>(null);
  readonly label = input.required<string>();

  protected readonly min = MIN;
  protected readonly max = MAX;
  protected readonly format = formatScore;
  protected readonly marks = Array.from({ length: MAX - MIN + 1 }, (_, i) => ({
    size: i % 10 === 0 ? 'big' : i % 5 === 0 ? 'medium' : '',
    text: i % 10 === 0 ? `${(i + MIN) / 10}` : '',
  }));
  protected readonly tenths = (value: number | null) => Math.round((value ?? START) * 10);

  private readonly strip = viewChild.required<ElementRef<HTMLElement>>('strip');
  private readonly tape = viewChild.required<ElementRef<HTMLElement>>('tape');
  private readonly range = viewChild.required<ElementRef<HTMLInputElement>>('range');
  readonly #still = mediaQuery(REDUCED_MOTION);

  #x = 0;
  /** Pixels per second. */
  #speed = 0;
  #frame = 0;
  #start: { pointer: number; x: number } | undefined;
  #trail: { time: number; pointer: number }[] = [];

  constructor() {
    effect(() => {
      const tenths = this.tenths(this.value());
      // While it moves, the value comes from the tape and not the other way round.
      if (this.#start || this.#frame) return;
      this.#x = -(tenths - MIN) * STEP;
      this.#place();
    });
    inject(DestroyRef).onDestroy(() => cancelAnimationFrame(this.#frame));
  }

  focus(): void {
    this.range().nativeElement.focus({ preventScroll: true });
  }

  /** Buttons and keys win over a tape that is still moving. */
  set(value: number): void {
    this.#stop();
    this.value.set(Math.min(SCORE_MAX, Math.max(SCORE_MIN, Math.round(value * 10) / 10)));
    this.#x = -(this.tenths(this.value()) - MIN) * STEP;
    this.#place();
  }

  protected typed(): void {
    this.set(Number(this.range().nativeElement.value) / 10);
  }

  protected grab(event: PointerEvent): void {
    if (event.button) return;
    this.#stop();
    this.strip().nativeElement.setPointerCapture(event.pointerId);
    this.#start = { pointer: event.clientX, x: this.#x };
    this.#trail = [{ time: event.timeStamp, pointer: event.clientX }];
    event.preventDefault();
    this.focus();
  }

  protected drag(event: PointerEvent): void {
    if (!this.#start) return;
    let x = this.#start.x + event.clientX - this.#start.pointer;
    if (x > 0) x = resist(x);
    if (x < END) x = END - resist(END - x);
    this.#x = x;
    this.#trail = [...this.#trail.slice(-3), { time: event.timeStamp, pointer: event.clientX }];
    this.#place();
    this.#read();
  }

  protected release(event: PointerEvent): void {
    if (!this.#start) return;
    const tapped =
      event.type === 'pointerup' && Math.abs(event.clientX - this.#start.pointer) < STEP / 3;
    this.#start = undefined;
    if (tapped) {
      const box = this.strip().nativeElement.getBoundingClientRect();
      return this.#settle(clamp(this.#x - (event.clientX - box.left - box.width / 2)));
    }
    const first = this.#trail[0]!;
    const last = this.#trail.at(-1)!;
    // Held still before letting go: no impulse.
    const stopped = event.timeStamp - last.time > 50 || last.time === first.time;
    this.#speed =
      event.type === 'pointercancel' || stopped
        ? 0
        : ((last.pointer - first.pointer) / (last.time - first.time)) * 1000;
    this.#settle(clamp(this.#x + this.#speed * 0.099));
  }

  #settle(target: number): void {
    const finish = () => {
      this.#stop();
      this.#x = target;
      this.#place();
      this.#read();
    };
    if (this.#still()) return finish();
    let before = performance.now();
    const step = (now: number) => {
      const time = Math.min(0.032, Math.max(0, (now - before) / 1000)) / 4;
      before = now;
      for (let i = 0; i < 4; i++) {
        this.#speed += (-SPRING * SPRING * (this.#x - target) - 2 * SPRING * this.#speed) * time;
        this.#x += this.#speed * time;
      }
      if (Math.abs(this.#x - target) < 0.3 && Math.abs(this.#speed) < 8) return finish();
      this.#place();
      this.#read();
      this.#frame = requestAnimationFrame(step);
    };
    this.#frame = requestAnimationFrame(step);
  }

  #stop(): void {
    cancelAnimationFrame(this.#frame);
    this.#frame = 0;
    this.#speed = 0;
  }

  #place(): void {
    this.tape().nativeElement.style.transform = `translate3d(${this.#x}px, 0, 0)`;
  }

  #read(): void {
    const tenths = Math.min(MAX, Math.max(MIN, Math.round(-this.#x / STEP) + MIN));
    if (untracked(this.value) !== tenths / 10) this.value.set(tenths / 10);
  }
}
