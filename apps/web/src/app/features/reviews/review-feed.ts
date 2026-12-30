import { HttpClient } from '@angular/common/http';
import { Component, computed, DestroyRef, effect, inject, input, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { ReviewList } from '@vinlist/shared';
import { Connection } from '../../core/connection';
import { Copies } from '../../core/copies';
import { KeptLists } from '../../core/kept-lists';
import { onBack } from '../../core/on-back';
import { applied, listKey, Reactions } from '../../core/reactions';
import { LoadMore } from '../../shared/load-more';
import { LoadError } from '../../shared/notices';
import { Paged } from '../../shared/paged';
import { SkeletonReviews } from '../../shared/skeleton';
import { SpotifyCredit } from '../../shared/spotify';
import { pluralize } from '../../shared/text';
import { ReviewItem } from './review-item';

/** Reviews of `url`, more of them when getting to the end. What goes inside is for none. */
@Component({
  selector: 'app-review-feed',
  imports: [LoadError, LoadMore, ReviewItem, SkeletonReviews, SpotifyCredit],
  styles: `
    @media (width >= 700px) {
      .review-columns {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        column-gap: 2.5rem;
      }
      .review-columns > :nth-child(2) {
        border-top: 0;
      }
    }
  `,
  template: `<p class="sr-only" role="status">{{ announcement() }}</p>
    @if (reviews().length) {
      @if (fromSpotify()) {
        <app-spotify-credit class="mb-3 text-ink-2" />
      }
      <ul class="glass px-5 md:px-7" [class.review-columns]="columns()">
        @for (review of reviews(); track review.id) {
          <li class="border-t border-line first:border-t-0">
            <app-review-item [review]="review" />
          </li>
        }
      </ul>
    }
    @if (list.loading()) {
      <app-skeleton-reviews
        class="glass px-5 md:px-7"
        [class.mt-6]="reviews().length"
        [count]="reviews().length ? 1 : 3"
      />
    } @else if (list.failed()) {
      <app-load-error
        class="mt-6 block"
        [heading]="
          list.appending() ? 'No pudimos cargar más reseñas' : 'No pudimos cargar las reseñas'
        "
        (retry)="load(list.appending() ? next() : null)"
      />
    } @else if (next() && !connection.online()) {
      <p class="mt-4 text-[0.875rem] text-ink-2">Las demás se cargan cuando vuelva la conexión.</p>
    } @else if (next(); as after) {
      <app-load-more (reached)="load(after)" />
    } @else if (reviews().length) {
      <p class="mt-4 text-[0.875rem] text-ink-2">No hay más reseñas.</p>
    } @else if (list.last()) {
      <ng-content />
    }`,
})
export class ReviewFeed {
  readonly url = input.required<string>();
  /** The page was opened going back or forward. */
  readonly returning = input(false);
  /** Two by two when there is room. */
  readonly columns = input(false);
  readonly #http = inject(HttpClient);
  readonly #lists = inject(KeptLists);

  protected readonly connection = inject(Connection);
  readonly #copies = inject(Copies);
  /** When it was downloaded, if it came from the device. */
  readonly copied = computed(() => this.#copies.dateOf(this.url()));

  protected readonly list = new Paged<ReviewList>();
  /** One that changes page while the person reads does not show twice. */
  protected readonly reviews = computed(() => [
    ...new Map(
      this.list.pages().flatMap(({ reviews }) => reviews.map((review) => [review.id, review])),
    ).values(),
  ]);
  protected readonly next = computed(() => this.list.last()?.next ?? null);
  protected readonly fromSpotify = computed(() =>
    this.reviews().some(({ resource }) => resource.fromSpotify),
  );
  /** There is nothing to show, and it is not a problem. */
  readonly empty = computed(() => this.list.settled() && !this.reviews().length);
  protected readonly announcement = computed(() => {
    if (this.list.loading()) {
      return this.list.appending() ? 'Cargando más reseñas' : 'Cargando las reseñas';
    }
    if (this.list.failed() || this.list.pages().length < 2) return '';
    const more = this.list.last()!.reviews.length;
    return more === 1
      ? 'Se cargó 1 reseña más'
      : `Se cargaron ${pluralize(more, 'reseña', 'reseñas')} más`;
  });

  constructor() {
    let first = true;
    effect(() => {
      const url = this.url();
      untracked(() => {
        const kept =
          first && this.returning() ? this.#lists.get<ReviewList[]>(listKey(url)) : undefined;
        first = false;
        this.list.reset(kept);
        if (!kept) this.load();
      });
    });
    // What was read stays, unless it is an old copy.
    onBack(() => {
      if (this.copied()) this.load();
    });
    inject(Reactions)
      .changed.pipe(takeUntilDestroyed())
      .subscribe(({ id, change }) =>
        this.list.pages.update((pages) =>
          pages.map((page) => ({ ...page, reviews: applied(page.reviews, id, change) })),
        ),
      );
    inject(DestroyRef).onDestroy(() => {
      this.list.stop();
      if (this.list.settled() && this.reviews().length) {
        this.#lists.keep(listKey(this.url()), this.list.pages());
      }
    });
  }

  protected load(after: string | null = null): void {
    this.list.load(
      this.#http.get<ReviewList>(this.url(), { params: after ? { after } : {} }),
      after !== null,
    );
  }
}
