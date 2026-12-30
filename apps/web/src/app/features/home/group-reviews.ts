import { httpResource } from '@angular/common/http';
import { Component, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import type { ReviewList } from '@vinlist/shared';
import { onBack } from '../../core/on-back';
import { applied, Reactions } from '../../core/reactions';
import { SpotifyCredit } from '../../shared/spotify';
import { ReviewItem } from '../reviews/review-item';

const SHOWN = 3;

/** The start of the feed. Without reviews or without an answer, the home page goes on without it. */
@Component({
  selector: 'app-group-reviews',
  imports: [ReviewItem, RouterLink, SpotifyCredit],
  host: { class: 'block empty:hidden' },
  template: `@if (reviews().length) {
    <section class="glass box" aria-labelledby="group-reviews">
      <h2 id="group-reviews" class="title-2">Del grupo</h2>
      <ul class="grid gap-x-10 min-[1240px]:grid-cols-3">
        @for (review of reviews(); track review.id) {
          <li class="border-t border-line first:border-t-0 min-[1240px]:border-t-0">
            <app-review-item [review]="review" />
          </li>
        }
      </ul>
      <div class="mt-2 flex flex-wrap items-center justify-between gap-3">
        <a class="btn" routerLink="/feed">Ver el feed</a>
        @if (fromSpotify()) {
          <app-spotify-credit class="text-ink-2" />
        }
      </div>
    </section>
  }`,
})
export class GroupReviews {
  readonly #feed = httpResource<ReviewList>(() => '/api/feed');
  protected readonly reviews = computed(() =>
    this.#feed.hasValue() ? this.#feed.value().reviews.slice(0, SHOWN) : [],
  );
  protected readonly fromSpotify = computed(() =>
    this.reviews().some(({ resource }) => resource.fromSpotify),
  );

  constructor() {
    onBack(() => this.#feed.reload());
    inject(Reactions)
      .changed.pipe(takeUntilDestroyed())
      .subscribe(({ id, change }) => {
        if (!this.#feed.hasValue()) return;
        this.#feed.update(
          (list) => list && { ...list, reviews: applied(list.reviews, id, change) },
        );
      });
  }
}
