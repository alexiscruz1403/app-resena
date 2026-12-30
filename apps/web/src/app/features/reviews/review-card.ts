import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatScore, type Review } from '@vinlist/shared';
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
  styleUrl: '../../shared/seal.css',
  template: `@let r = review();
    <article class="grid gap-x-6 gap-y-4 md:grid-cols-[auto_minmax(0,1fr)]">
      @if (r.score !== null) {
        <b class="seal score size-24 text-[2.25rem]"
          ><span><span class="sr-only">Puntaje: </span>{{ format(r.score) }}</span></b
        >
      }
      <div class="grid min-w-0 content-start gap-4 only:col-span-full">
        @if (r.body) {
          <p class="quote max-w-[60ch] text-[1.5rem] leading-[1.25] md:text-[1.75rem]">
            {{ r.body }}
          </p>
        }
        @if (progress()) {
          <p class="text-ink-2">{{ progress() }}</p>
        }
        <a
          class="flex max-w-full items-center gap-3 justify-self-start hover:underline"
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
        <a
          class="row-link -mx-2 flex items-center gap-3.5 rounded-base p-2"
          [routerLink]="link().path"
          [queryParams]="link().query"
        >
          <app-cover
            class="w-20"
            [kind]="r.kind === 'artist' ? 'artist' : 'release'"
            [url]="r.resource.cover"
          />
          <div class="min-w-0 flex-1">
            <b class="block text-[1.125rem] leading-tight font-bold wrap-anywhere">{{ title() }}</b>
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
      </div>
      @if (r.songs && r.songs.length > 1) {
        <app-review-songs class="col-span-full" [songs]="r.songs" />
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
