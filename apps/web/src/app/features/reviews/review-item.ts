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
  styles: `
    /* The whole review opens its page: one of its links covers it. The others stay over it. */
    article {
      position: relative;
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 0.875rem;
      padding-block: 1.75rem 1.25rem;
      isolation: isolate;
    }
    .cover-all::after {
      position: absolute;
      inset: 0 -0.75rem;
      border-radius: var(--radius-base);
      content: '';
      transition: background-color 140ms ease;
    }
    .cover-all:active::after {
      background: var(--color-surface-2);
    }
    .cover-all:focus-visible {
      outline: none;
    }
    .cover-all:focus-visible::after {
      outline: 3px solid var(--color-primary-text);
      outline-offset: -3px;
    }
    .over {
      position: relative;
      z-index: 1;
    }
    @media (width >= 700px) {
      article {
        grid-template-columns: auto minmax(0, 1fr);
        gap: 1.125rem;
        padding-block: 1.5rem;
      }
      .only {
        grid-column: 1 / -1;
      }
    }
    @media (hover: hover) and (pointer: fine) {
      .cover-all:hover::after {
        background: var(--color-surface-2);
      }
    }
  `,
  styleUrl: '../../shared/seal.css',
  template: `@let r = review();
    <article>
      @if (r.score !== null) {
        <a
          class="seal score"
          [class]="r.body ? 'over' : 'cover-all'"
          [routerLink]="['/review', r.id]"
          [attr.aria-label]="'Puntaje: ' + format(r.score) + '. Ver la reseña de ' + r.author.name"
          >{{ format(r.score) }}</a
        >
      }
      <div class="grid min-w-0 content-start gap-3" [class.only]="r.score === null">
        @if (r.body) {
          <a class="cover-all grid justify-self-start gap-2" [routerLink]="['/review', r.id]">
            <span class="quote max-w-[65ch]" [class.line-clamp-6]="r.body.length > long">{{
              r.body
            }}</span>
            @if (r.body.length > long) {
              <span class="link justify-self-start">Leer completa</span>
            }
          </a>
        }
        @if (progress()) {
          <p class="text-[0.9375rem] text-ink-2">{{ progress() }}</p>
        }
        <a
          class="over flex min-h-11 max-w-full items-center gap-3 justify-self-start rounded-base hover:underline"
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
        @if (withResource()) {
          <a
            class="over flex max-w-full items-center gap-3 justify-self-start rounded-base hover:underline"
            [routerLink]="link().path"
            [queryParams]="link().query"
          >
            <app-cover
              class="w-11"
              [kind]="r.kind === 'artist' ? 'artist' : 'release'"
              [url]="r.resource.cover"
            />
            <span class="min-w-0">
              <b class="block font-semibold wrap-anywhere">{{ title() }}</b>
              <small class="block text-[0.875rem] text-ink-2 wrap-anywhere">{{ facts() }}</small>
            </span>
          </a>
        }
        @if (r.hidden) {
          <app-only-you class="over justify-self-start" text="Reseña oculta. Solo vos la ves" />
        } @else {
          <app-reaction-bar class="over -ml-2.5 justify-self-start" [review]="r" />
        }
      </div>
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
