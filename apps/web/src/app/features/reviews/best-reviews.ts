import type { HttpResourceRef } from '@angular/common/http';
import { Component, inject, input } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { ResourceReviews } from '@vynlist/shared';
import { applied, Reactions } from '../../core/reactions';
import { LoadError } from '../../shared/notices';
import { SkeletonReviews } from '../../shared/skeleton';
import { ReviewItem } from './review-item';

/** The ones with a text of a record or an artist, the most liked first (CAT-8). */
@Component({
  selector: 'app-best-reviews',
  imports: [LoadError, ReviewItem, SkeletonReviews],
  template: `<section class="glass box" aria-labelledby="best-reviews">
    <h2 id="best-reviews" class="title-2">Mejores reseñas</h2>
    @if (reviews().hasValue()) {
      <ul class="empty:hidden">
        @for (review of reviews().value()!.top; track review.id) {
          <li class="border-t border-line first:border-t-0">
            <app-review-item [review]="review" [withResource]="false" />
          </li>
        }
      </ul>
      @if (!reviews().value()!.top.length) {
        <p class="mt-3.5">Nadie lo reseñó con texto todavía.</p>
      }
    } @else if (reviews().isLoading()) {
      <app-skeleton-reviews [count]="2" />
    } @else {
      <app-load-error
        class="mt-3.5 block"
        heading="No pudimos cargar las reseñas"
        (retry)="reviews().reload()"
      />
    }
  </section>`,
})
export class BestReviews {
  readonly reviews = input.required<HttpResourceRef<ResourceReviews | undefined>>();

  constructor() {
    inject(Reactions)
      .changed.pipe(takeUntilDestroyed())
      .subscribe(({ id, change }) => {
        if (!this.reviews().hasValue()) return;
        this.reviews().update((data) => data && { ...data, top: applied(data.top, id, change) });
      });
  }
}
