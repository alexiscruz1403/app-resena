import { Component, input } from '@angular/core';

/** What a resource is, its year and its genres. What is not known does not appear. */
@Component({
  selector: 'app-resource-facts',
  host: { class: 'grid justify-items-start gap-2 text-[0.9375rem]' },
  template: `@if (kind() || year()) {
      <p class="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        @if (kind()) {
          <span
            class="rounded-small px-2 py-0.5 text-[0.875rem] font-semibold"
            [class]="onHero() ? 'bg-highlight text-on-violet' : 'bg-surface-2 text-ink'"
            >{{ kind() }}</span
          >
        }
        @if (year()) {
          <span class="tabular-nums" [class]="onHero() ? 'text-muted' : 'text-ink-2'">{{
            year()
          }}</span>
        }
      </p>
    }
    @if (genres().length) {
      <ul class="flex flex-wrap gap-1.5" aria-label="Géneros">
        @for (genre of genres(); track genre) {
          <li
            class="rounded-small border px-1.5 py-px text-[0.8125rem] wrap-anywhere"
            [class]="onHero() ? 'border-muted/50 text-muted' : 'border-line text-ink-2'"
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
  /** Over the violet of a record or an artist. */
  readonly onHero = input(false);
}
