import { Component, computed, input } from '@angular/core';
import { DetailBar } from './detail-bar';

/** The shape of the rows while they load. */
@Component({
  selector: 'app-skeleton-rows',
  host: { class: 'after-200ms block', 'aria-hidden': 'true' },
  template: `@for (width of widths(); track $index) {
    <div class="flex items-center gap-4 border-t border-line py-2.5 first:border-t-0">
      <i
        class="bone flex-none"
        [style.width.rem]="coverSize()"
        [style.height.rem]="coverSize()"
      ></i>
      <span class="grid flex-1 gap-2">
        <i class="bone h-4" [style.width.%]="width"></i>
        <i class="bone h-3" [style.width.%]="width - 20"></i>
      </span>
    </div>
  }`,
})
export class SkeletonRows {
  readonly count = input(5);
  readonly coverSize = input(3.25);
  protected readonly widths = computed(() =>
    Array.from({ length: this.count() }, (_, i) => 62 - ((i * 7) % 25)),
  );
}

/** The shape of the reviews while they load. */
@Component({
  selector: 'app-skeleton-reviews',
  host: { class: 'after-200ms block', 'aria-hidden': 'true' },
  template: `@for (item of items(); track $index) {
    <div
      class="grid gap-4 border-t border-line py-6 first:border-t-0 md:grid-cols-[4rem_minmax(0,1fr)]"
    >
      <i class="bone size-16 rounded-full"></i>
      <span class="grid content-start gap-3">
        <i class="bone h-5 w-11/12"></i>
        <i class="bone h-5 w-3/5"></i>
        <i class="bone h-4 w-2/5"></i>
      </span>
    </div>
  }`,
})
export class SkeletonReviews {
  readonly count = input(3);
  protected readonly items = computed(() => Array.from({ length: this.count() }));
}

/** The shape of a detail while it loads. */
@Component({
  selector: 'app-skeleton-detail',
  imports: [DetailBar, SkeletonRows],
  styleUrl: './scene.css',
  template: `<div class="detail" aria-busy="true">
    <h1 class="sr-only">{{ message() }}</h1>
    @if (back(); as otherwise) {
      <app-detail-bar [otherwise]="otherwise" />
    }
    <div class="scene after-200ms" aria-hidden="true">
      <div class="scene-text">
        <i class="bone h-14 w-4/5"></i>
        <i class="bone h-5 w-2/5"></i>
        <i class="bone h-12 w-3/5"></i>
      </div>
      @if (portrait()) {
        <div class="portrait"><i class="bone aspect-square rounded-full"></i></div>
      } @else {
        <i class="bone aspect-square w-full max-w-88 justify-self-center rounded-full"></i>
      }
    </div>
    <div class="glass box"><app-skeleton-rows /></div>
  </div>`,
})
export class SkeletonDetail {
  readonly message = input.required<string>();
  /** An artist or a person, and not a record. */
  readonly portrait = input(false);
  /** Shows the button to go back, and where it goes without a page before. */
  readonly back = input<string>();
}
