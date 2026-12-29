import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatScore, type Review } from '@vynlist/shared';
import { Avatar } from '../../shared/avatar';
import { Cover } from '../../shared/cover';
import { ResourceFacts } from '../../shared/resource-facts';
import { formatDate } from '../../shared/text';
import { ReviewSongs } from './review-songs';
import { kindOf, linkOf, progressOf, titleOf } from './review-text';

/** Everything a review shows (RES-5). What is not known does not appear. */
@Component({
  selector: 'app-review-card',
  imports: [Avatar, Cover, ResourceFacts, ReviewSongs, RouterLink],
  template: `@let r = review();
    <article class="grid gap-4">
      <a
        class="row-link -mx-1 flex items-center gap-3.5 rounded-base p-1"
        [routerLink]="link().path"
        [queryParams]="link().query"
      >
        <app-cover
          class="w-20 md:w-26"
          [kind]="r.kind === 'artist' ? 'artist' : 'release'"
          [url]="r.resource.cover"
        />
        <div class="min-w-0 flex-1">
          <b class="block text-[1.25rem] leading-tight font-bold wrap-anywhere">{{ title() }}</b>
          @if (r.resource.artists.length) {
            <span class="block wrap-anywhere">{{ r.resource.artists.join(', ') }}</span>
          }
          @if (r.kind === 'recording' && r.resource.release?.title) {
            <span class="block wrap-anywhere">En “{{ r.resource.release!.title }}”</span>
          }
          <app-resource-facts
            class="mt-2"
            [kind]="kind()"
            [year]="r.resource.year"
            [genres]="r.resource.genres"
          />
        </div>
      </a>
      <header class="flex items-center gap-3">
        <a
          class="flex min-w-0 flex-1 items-center gap-3"
          [routerLink]="['/profile', r.author.username]"
        >
          <app-avatar
            class="size-11"
            [name]="r.author.name"
            [username]="r.author.username"
            [photo]="r.author.photo"
          />
          <span class="min-w-0">
            <b class="block font-semibold wrap-anywhere">{{ r.author.name }}</b>
            <time class="block text-[0.875rem] text-ink-2" [attr.datetime]="r.date">{{
              date()
            }}</time>
          </span>
        </a>
        @if (r.score !== null) {
          <span class="text-right">
            <b class="block text-[2.5rem] leading-none font-bold tracking-[-0.03em] tabular-nums"
              ><span class="sr-only">Puntaje: </span>{{ format(r.score) }}</b
            >
          </span>
        }
      </header>
      @if (progress()) {
        <p class="text-ink-2">{{ progress() }}</p>
      }
      @if (r.body) {
        <p class="max-w-[65ch] whitespace-pre-line wrap-anywhere">{{ r.body }}</p>
      }
      @if (r.songs && r.songs.length > 1) {
        <app-review-songs [songs]="r.songs" />
      }
    </article>`,
})
export class ReviewCard {
  readonly review = input.required<Review>();
  protected readonly format = formatScore;
  protected readonly title = computed(() => titleOf(this.review()));
  protected readonly date = computed(() => formatDate(this.review().date));
  protected readonly kind = computed(() => kindOf(this.review()));
  protected readonly progress = computed(() => progressOf(this.review()));
  protected readonly link = computed(() => linkOf(this.review()));
}
