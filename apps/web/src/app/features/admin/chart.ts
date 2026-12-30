import { Component, computed, type ElementRef, input, signal, viewChild } from '@angular/core';
import { Icon } from '../../shared/icon';
import { pluralize } from '../../shared/text';

export interface Point {
  /** Short, for the axis. */
  label: string;
  /** In full, for whoever reads the value. */
  name: string;
  value: number;
}

const HALVES = [1, 2, 3, 4, 5, 10, 15, 20, 25, 50, 100, 250, 500, 1000];

/**
 * One series, in one colour. Each value can be read with the pointer, a finger or the arrows, and all
 * of them in the table (ADM-3). For the keyboard and the screen readers it is a slider over the points.
 */
@Component({
  selector: 'app-chart',
  imports: [Icon],
  template: `<h2 class="title-2" [id]="id">{{ heading() }}</h2>
    <p class="text-[0.9375rem] text-ink-2">{{ description() }}</p>
    <div
      class="plot"
      role="slider"
      tabindex="0"
      aria-valuemin="1"
      [attr.aria-labelledby]="id"
      [attr.aria-valuemax]="points().length"
      [attr.aria-valuenow]="(current() ?? last()) + 1"
      [attr.aria-valuetext]="spoken()"
      (focus)="current() === null && current.set(last())"
      (blur)="current.set(null)"
      (keydown)="move($event)"
      (pointerdown)="point($event)"
      (pointermove)="point($event)"
      (pointerleave)="leave($event)"
    >
      <div class="axis-y" aria-hidden="true">
        <span>{{ half() * 2 }}</span><span>{{ half() }}</span
        ><span>0</span>
      </div>
      <div #canvas class="canvas" aria-hidden="true">
        @if (kind() === 'line') {
          <svg viewBox="0 0 100 100" preserveAspectRatio="none">
            <path [attr.d]="path()" vector-effect="non-scaling-stroke" />
          </svg>
          <i class="end" [style.left.%]="xOf(last())" [style.bottom.%]="heightOf(last())"></i>
        } @else {
          @for (point of points(); track $index) {
            <i
              class="column"
              [class.read]="current() === $index"
              [style.--value]="heightOf($index) + '%'"
            ></i>
          }
        }
        @if (reading(); as point) {
          @if (kind() === 'line') {
            <i class="cross" [style.left.%]="xOf(current()!)"></i>
          }
          <p
            class="tip"
            [style.left.%]="xOf(current()!)"
            [style.transform]="'translateX(-' + xOf(current()!) + '%)'"
          >
            <b class="block">{{ count(point.value) }}</b>{{ point.name }}
          </p>
        }
      </div>
      <div class="axis-x" [class.every]="everyLabel()" aria-hidden="true">
        @for (label of labels(); track $index) {
          <span>{{ label }}</span>
        }
      </div>
    </div>
    <details class="table">
      <summary
        class="inline-flex min-h-11 cursor-pointer items-center gap-1 rounded-base text-[0.9375rem] font-semibold text-primary-text"
      >
        Ver tabla<span class="sr-only"> de {{ heading().toLowerCase() }}</span
        ><app-icon name="down" [size]="16" />
      </summary>
      <div
        class="max-h-56 overflow-auto"
        tabindex="0"
        role="group"
        [attr.aria-label]="'Tabla: ' + heading()"
      >
        <table class="w-full text-left tabular-nums">
          <thead>
            <tr>
              <th scope="col" class="cell">{{ axis() }}</th>
              <th scope="col" class="cell text-right">{{ unit()[2] }}</th>
            </tr>
          </thead>
          <tbody>
            @for (point of points(); track $index) {
              <tr>
                <th scope="row" class="cell font-normal">{{ point.name }}</th>
                <td class="cell text-right">{{ point.value }}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </details>`,
  styles: `
    :host {
      display: grid;
      min-width: 0;
      align-content: start;
      gap: 0.25rem;
    }
    .plot {
      display: grid;
      grid-template: 11rem auto / 1.75rem minmax(0, 1fr);
      gap: 0.375rem 0.5rem;
      /* Room for the value that is read. */
      padding-top: 3.25rem;
      border-radius: var(--radius-small);
      color: var(--color-ink-2);
      font-size: 0.875rem;
      font-variant-numeric: tabular-nums;
      touch-action: pan-y;
    }
    .axis-y {
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      margin-block: -0.65em;
      text-align: right;
    }
    .axis-x {
      display: flex;
      grid-column: 2;
      justify-content: space-between;
    }
    .axis-x.every span {
      flex: 1;
      text-align: center;
    }
    .canvas {
      position: relative;
      display: flex;
      align-items: flex-end;
      border-bottom: 1px solid var(--color-border);
      background:
        linear-gradient(var(--color-line) 0 0) top / 100% 1px no-repeat,
        linear-gradient(var(--color-line) 0 0) center / 100% 1px no-repeat;
    }
    .column {
      position: relative;
      flex: 1;
      height: 100%;
    }
    .column::after {
      position: absolute;
      bottom: 0;
      left: 50%;
      width: min(calc(100% - 2px), 24px);
      height: var(--value);
      border-radius: 4px 4px 0 0;
      background: var(--color-graphic);
      content: '';
      transform: translateX(-50%);
    }
    .column.read::after {
      background: var(--color-ink);
    }
    svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      overflow: visible;
    }
    path {
      fill: none;
      stroke: var(--color-graphic);
      stroke-linecap: round;
      stroke-linejoin: round;
      stroke-width: 2;
    }
    .end {
      position: absolute;
      width: 10px;
      height: 10px;
      margin: 0 0 -5px -5px;
      border-radius: 50%;
      background: var(--color-graphic);
      box-shadow: 0 0 0 2px var(--color-background);
    }
    .cross {
      position: absolute;
      inset-block: 0;
      width: 1px;
      background: var(--color-ink);
    }
    .tip {
      position: absolute;
      bottom: calc(100% + 0.25rem);
      z-index: 1;
      padding: 0.25rem 0.625rem;
      border-radius: var(--radius-base);
      background: var(--color-ink);
      box-shadow: 0 4px 12px #0003;
      color: var(--color-background);
      pointer-events: none;
      white-space: nowrap;
    }
    summary {
      list-style: none;
    }
    summary::-webkit-details-marker {
      display: none;
    }
    details[open] summary app-icon {
      transform: rotate(180deg);
    }
    .cell {
      border-bottom: 1px solid var(--color-line);
      padding: 0.375rem 0.25rem;
    }
    /* The browser takes the colours away, and the columns would disappear. */
    @media (forced-colors: active) {
      .column::after,
      .end {
        background: CanvasText;
        forced-color-adjust: none;
      }
      .column.read::after {
        background: Highlight;
      }
    }
  `,
})
export class Chart {
  readonly heading = input.required<string>();
  readonly description = input.required<string>();
  readonly points = input.required<Point[]>();
  readonly kind = input<'columns' | 'line'>('columns');
  /** One, many, and the title of the column. */
  readonly unit = input.required<readonly [string, string, string]>();
  /** What the points are, for the table. */
  readonly axis = input('Fecha');
  /** A few points: each one has its name below. */
  readonly everyLabel = input(false);

  protected readonly id = `chart-${next++}`;
  protected readonly current = signal<number | null>(null);
  protected readonly last = computed(() => this.points().length - 1);
  protected readonly reading = computed(() => {
    const n = this.current();
    return n === null ? undefined : this.points()[n];
  });
  protected readonly half = computed(() => {
    const most = Math.max(...this.points().map(({ value }) => value));
    return HALVES.find((half) => half * 2 >= most) ?? Math.ceil(most / 2);
  });
  protected readonly labels = computed(() => {
    const points = this.points();
    const shown = this.everyLabel()
      ? points
      : [points[0], points[points.length >> 1], points.at(-1)];
    return shown.map((point) => point?.label);
  });
  protected readonly path = computed(
    () =>
      `M${this.points()
        .map((_, n) => `${this.xOf(n)} ${100 - this.heightOf(n)}`)
        .join('L')}`,
  );
  protected readonly spoken = computed(() => {
    const point = this.points()[this.current() ?? this.last()];
    return point && `${point.name}: ${this.count(point.value)}`;
  });
  private readonly canvas = viewChild.required<ElementRef<HTMLElement>>('canvas');

  protected xOf(n: number): number {
    return ((n + 0.5) / this.points().length) * 100;
  }
  protected heightOf(n: number): number {
    return ((this.points()[n]?.value ?? 0) / (this.half() * 2)) * 100;
  }
  protected count(value: number): string {
    return pluralize(value, this.unit()[0], this.unit()[1]);
  }

  protected point({ clientX }: PointerEvent): void {
    const { left, width } = this.canvas().nativeElement.getBoundingClientRect();
    this.#read(Math.floor(((clientX - left) / width) * this.points().length));
  }

  /** A finger that goes away leaves the value to be read. */
  protected leave({ pointerType, currentTarget }: PointerEvent): void {
    if (pointerType === 'mouse' && document.activeElement !== currentTarget) this.current.set(null);
  }

  protected move(event: KeyboardEvent): void {
    const now = this.current() ?? this.last();
    const to = {
      ArrowLeft: now - 1,
      ArrowDown: now - 1,
      ArrowRight: now + 1,
      ArrowUp: now + 1,
      Home: 0,
      End: this.last(),
    }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    this.#read(to);
  }

  #read(n: number): void {
    this.current.set(Math.max(0, Math.min(this.last(), n)));
  }
}

let next = 0;
