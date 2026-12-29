import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatScore, type RankedRelease } from '@vynlist/shared';
import { Cover } from '../../shared/cover';

/** The best or the worst records of a person (PER-4). */
@Component({
  selector: 'app-ranked-list',
  imports: [Cover, RouterLink],
  template: `<ol class="border-t border-line">
    @for (release of releases(); track release.reviewId) {
      <li class="border-b border-line">
        <a
          class="row-link flex items-center gap-3.5 rounded-base px-1 py-2.5"
          [routerLink]="['/review', release.reviewId]"
        >
          <app-cover class="w-13" [url]="release.cover" />
          <span class="min-w-0 flex-1">
            <b class="block font-semibold wrap-anywhere">{{
              release.title ?? 'Disco sin título'
            }}</b>
            <small class="block text-[0.875rem] text-ink-2 wrap-anywhere">{{
              facts(release)
            }}</small>
          </span>
          <b class="text-[1.25rem] font-bold tabular-nums"
            ><span class="sr-only">Puntaje: </span>{{ format(release.score) }}</b
          >
        </a>
      </li>
    }
  </ol>`,
})
export class RankedList {
  readonly releases = input.required<RankedRelease[]>();
  protected readonly format = formatScore;
  protected readonly facts = ({ artists, year }: RankedRelease) =>
    [artists.join(', '), year].filter(Boolean).join(', ');
}
