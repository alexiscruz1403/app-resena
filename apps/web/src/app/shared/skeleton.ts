import { Component, computed, input } from '@angular/core';

/** The shape of the rows while they load. */
@Component({
  selector: 'app-skeleton-rows',
  host: { class: 'after-200ms block', 'aria-hidden': 'true' },
  template: `@for (width of widths(); track $index) {
    <div class="flex items-center gap-4 border-b border-line py-2.5">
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

/** The shape of a detail while it loads. */
@Component({
  selector: 'app-skeleton-detail',
  imports: [SkeletonRows],
  template: `<div aria-busy="true">
    <h1 class="sr-only">{{ message() }}</h1>
    <div class="bg-hero px-4 py-6 md:px-6 lg:px-9" aria-hidden="true">
      <div class="after-200ms flex items-center gap-4">
        <i class="bone size-26 flex-none md:size-36"></i>
        <div class="grid flex-1 gap-3">
          <i class="bone h-7 w-3/5"></i>
          <i class="bone h-4 w-2/5"></i>
        </div>
      </div>
    </div>
    <div class="px-4 py-8 md:px-6 lg:px-9"><app-skeleton-rows /></div>
  </div>`,
})
export class SkeletonDetail {
  readonly message = input.required<string>();
}
