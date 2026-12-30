import { Component, computed, input } from '@angular/core';
import { formatScore, type ReviewSong } from '@vinlist/shared';
import { RouterLink } from '@angular/router';
import { Icon } from '../../shared/icon';

/** The songs of a reviewed record, closed at first: a long record has many. */
@Component({
  selector: 'app-review-songs',
  imports: [Icon, RouterLink],
  styles: `
    .songs summary {
      cursor: pointer;
      list-style: none;
    }
    .songs summary::-webkit-details-marker {
      display: none;
    }
    .songs[open] summary app-icon {
      transform: rotate(180deg);
    }
  `,
  template: `<details class="songs border-y border-line">
    <summary class="flex min-h-13 items-center justify-between gap-3 py-2 font-semibold">
      Puntajes por canción<app-icon class="text-ink-2" name="down" />
    </summary>
    @for (part of parts(); track part.disc) {
      @if (parts().length > 1) {
        <h2 class="mt-3 text-[1.0625rem] font-bold">Disco {{ part.disc }}</h2>
      }
      <ol class="pb-2">
        @for (song of part.songs; track song.position) {
          <li
            class="grid grid-cols-[2rem_minmax(0,1fr)_auto] gap-x-2 border-t border-line py-2.5 tabular-nums"
          >
            <span class="text-ink-2">{{ song.position }}</span>
            <span class="wrap-anywhere">{{ song.title ?? 'Canción ' + song.position }}</span>
            @if (song.score !== null) {
              <b class="font-bold"
                ><span class="sr-only">Puntaje: </span>{{ format(song.score) }}</b
              >
            } @else {
              <span class="text-ink-2"
                ><span aria-hidden="true">–</span><span class="sr-only">Sin puntuar</span></span
              >
            }
            @if (song.body) {
              <p
                class="col-span-2 col-start-2 mt-1 max-w-[65ch] whitespace-pre-line text-ink-2 wrap-anywhere"
              >
                {{ song.body }}
              </p>
              @if (song.id) {
                <a
                  class="link col-span-2 col-start-2 justify-self-start"
                  [routerLink]="['/review', song.id]"
                  [attr.aria-label]="'Ver la reseña de “' + (song.title ?? 'esta canción') + '”'"
                  >Ver la reseña</a
                >
              }
            }
          </li>
        }
      </ol>
    }
  </details>`,
})
export class ReviewSongs {
  readonly songs = input.required<ReviewSong[]>();
  protected readonly format = formatScore;
  protected readonly parts = computed(() => {
    const parts = new Map<number, ReviewSong[]>();
    for (const song of this.songs()) {
      parts.set(song.disc, [...(parts.get(song.disc) ?? []), song]);
    }
    return [...parts].map(([disc, songs]) => ({ disc, songs }));
  });
}
