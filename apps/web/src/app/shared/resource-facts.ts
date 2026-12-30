import { Component, input } from '@angular/core';

/** What a resource is, its year and its genres. What is not known does not appear. */
@Component({
  selector: 'app-resource-facts',
  host: { class: 'grid justify-items-start gap-2 text-[0.9375rem]' },
  template: `@if (kind() || year()) {
      <p class="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        @if (kind()) {
          <span
            class="rounded-full bg-surface-2 px-2.5 py-0.5 text-[0.875rem] font-semibold text-ink"
            >{{ kind() }}</span
          >
        }
        @if (year()) {
          <span class="text-ink-2 tabular-nums">{{ year() }}</span>
        }
      </p>
    }
    @if (genres().length) {
      <ul class="flex flex-wrap gap-1.5" aria-label="Géneros">
        @for (genre of genres(); track genre) {
          <li
            class="rounded-full border border-line px-2 py-px text-[0.8125rem] text-ink-2 wrap-anywhere"
          >
            {{ genre }}
          </li>
        }
      </ul>
    }`,
})
export class ResourceFacts {
  readonly kind = input<string>();
  readonly year = input<number | null>(null);
  readonly genres = input<string[]>([]);
}
