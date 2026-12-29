import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatScore, type Review } from '@vynlist/shared';
import { Avatar } from '../../shared/avatar';
import { Cover } from '../../shared/cover';
import { formatDate } from '../../shared/text';
import { OnlyYou } from './only-you';
import { ReactionBar } from './reaction-bar';
import { kindOf, linkOf, progressOf, titleOf } from './review-text';

/** From here on, a text is cut and its page has all of it. */
const LONG = 400;

/** A review inside a list. */
@Component({
  selector: 'app-review-item',
  imports: [Avatar, Cover, OnlyYou, ReactionBar, RouterLink],
  template: `@let r = review();
    <article class="grid gap-3 py-4">
      @if (withResource()) {
        <a
          class="row-link -mx-1 flex items-center gap-3.5 rounded-base p-1"
          [routerLink]="link().path"
          [queryParams]="link().query"
        >
          <app-cover
            class="w-13"
            [kind]="r.kind === 'artist' ? 'artist' : 'release'"
            [url]="r.resource.cover"
          />
          <span class="min-w-0 flex-1">
            <b class="block font-semibold wrap-anywhere">{{ title() }}</b>
            <small class="block text-[0.875rem] text-ink-2 wrap-anywhere">{{ facts() }}</small>
          </span>
        </a>
      }
      <header class="flex items-center gap-3">
        <a
          class="row-link flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-base"
          [routerLink]="['/profile', r.author.username]"
        >
          <app-avatar
            class="size-10"
            [name]="r.author.name"
            [username]="r.author.username"
            [photo]="r.author.photo"
          />
          <span class="min-w-0">
            <b class="block font-semibold wrap-anywhere">{{ r.author.name }}</b>
            <small class="block text-[0.875rem] text-ink-2 wrap-anywhere"
              >&#64;{{ r.author.username }},
              <time [attr.datetime]="r.date">{{ date() }}</time></small
            >
          </span>
        </a>
        @if (r.score !== null) {
          <a
            class="row-link -mr-2 flex min-h-11 min-w-11 items-center justify-end rounded-base px-2 text-[1.5rem] leading-none font-bold tabular-nums"
            [routerLink]="['/review', r.id]"
            [attr.aria-label]="
              'Puntaje: ' + format(r.score) + '. Ver la reseña de ' + r.author.name
            "
            >{{ format(r.score) }}</a
          >
        }
      </header>
      @if (progress()) {
        <p class="text-[0.9375rem] text-ink-2">{{ progress() }}</p>
      }
      @if (r.body) {
        <a
          class="row-link -mx-1 grid max-w-[65ch] gap-3 justify-self-start rounded-base p-1"
          [routerLink]="['/review', r.id]"
        >
          <span
            class="whitespace-pre-line wrap-anywhere"
            [class.line-clamp-6]="r.body.length > long"
            >{{ r.body }}</span
          >
          @if (r.body.length > long) {
            <span class="link justify-self-start">Leer completa</span>
          }
        </a>
      }
      @if (r.hidden) {
        <app-only-you text="Reseña oculta. Solo vos la ves" />
      } @else {
        <app-reaction-bar [review]="r" />
      }
    </article>`,
})
export class ReviewItem {
  readonly review = input.required<Review>();
  /** False in the page of the record or the artist. */
  readonly withResource = input(true);
  protected readonly long = LONG;
  protected readonly format = formatScore;
  protected readonly title = computed(() => titleOf(this.review()));
  protected readonly link = computed(() => linkOf(this.review()));
  protected readonly date = computed(() => formatDate(this.review().date));
  protected readonly progress = computed(() => progressOf(this.review()));
  protected readonly facts = computed(() => {
    const { resource } = this.review();
    return [resource.artists.join(', '), kindOf(this.review()), resource.year]
      .filter(Boolean)
      .join(', ');
  });
}
