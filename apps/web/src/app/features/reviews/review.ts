import { httpResource } from '@angular/common/http';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import type { Review as ReviewData } from '@vynlist/shared';
import { conflictIn, Reviews, type Target } from '../../core/reviews';
import { messageOf } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { LoadError, NotFound } from '../../shared/notices';
import { SkeletonRows } from '../../shared/skeleton';
import { SpotifyCredit } from '../../shared/spotify';
import { Toasts } from '../../shared/toasts';
import { DeleteRelease } from './delete-release';
import { linkOf, ReviewCard, titleOf } from './review-card';

@Component({
  selector: 'app-review',
  imports: [
    DeleteRelease,
    Icon,
    LoadError,
    NotFound,
    ReviewCard,
    RouterLink,
    SkeletonRows,
    SpotifyCredit,
  ],
  template: `<div class="page">
    @if (review.hasValue()) {
      @let r = review.value();
      <h1 class="title-1" tabindex="-1">Reseña</h1>
      <app-review-card [review]="r" />
      @if (r.isMine) {
        <p class="font-semibold text-error empty:hidden" role="alert">{{ problem() }}</p>
        <div class="flex flex-wrap gap-2.5">
          <a class="btn btn-primary" [routerLink]="link().path" [queryParams]="link().query"
            ><app-icon name="edit" [size]="18" />Editar</a
          >
          <button type="button" class="btn" [disabled]="busy()" (click)="remove(dialog)">
            <app-icon name="trash" [size]="18" />{{ busy() ? 'Borrando…' : 'Borrar' }}
          </button>
        </div>
        <app-delete-release
          #dialog
          [target]="target()"
          [current]="r"
          (deleted)="leave()"
          (stale)="review.reload()"
        />
      }
      @if (r.resource.fromSpotify) {
        <app-spotify-credit
          class="border-t border-line pt-3.5 text-ink-2"
          text="Portada y datos:"
          [musicbrainz]="r.resource.genres.length > 0"
        />
      }
    } @else if (review.isLoading()) {
      <h1 class="sr-only" tabindex="-1">Cargando la reseña</h1>
      <app-skeleton-rows class="after-200ms" [count]="2" />
    } @else if (notFound()) {
      <app-not-found
        heading="Esta reseña no está disponible"
        [link]="{ path: '/', text: 'Ir al inicio' }"
      />
    } @else {
      <h1 class="sr-only" tabindex="-1">Reseña</h1>
      <app-load-error heading="No pudimos cargar la reseña" (retry)="review.reload()" />
    }
  </div>`,
})
export class Review {
  readonly id = input.required<string>();
  protected readonly review = httpResource<ReviewData>(
    () => `/api/reviews/${encodeURIComponent(this.id())}`,
  );
  protected readonly notFound = computed(() => [400, 404].includes(this.review.statusCode() ?? 0));
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  readonly #reviews = inject(Reviews);
  readonly #toasts = inject(Toasts);
  readonly #router = inject(Router);

  protected readonly target = computed<Target>(() => {
    const review = this.review.value()!;
    const { id, release } = review.resource;
    return {
      kind: review.kind,
      id,
      name: titleOf(review),
      ...(review.kind === 'recording' && { release: release?.id }),
    };
  });
  protected readonly link = computed(() => linkOf(this.review.value()!));

  constructor() {
    const title = inject(Title);
    effect(() => {
      if (!this.review.hasValue()) return;
      const review = this.review.value();
      title.setTitle(`${titleOf(review)}, por ${review.author.name} · Vynlist`);
    });
  }

  /** A song or an artist can be undone, so nothing is asked first. */
  protected async remove(dialog: DeleteRelease): Promise<void> {
    const review = this.review.value()!;
    if (review.kind === 'release') return dialog.open();
    const target = this.target();
    this.busy.set(true);
    this.problem.set('');
    try {
      const { version } = await this.#reviews.remove(target, review);
      this.#toasts.show(`Borraste tu reseña de “${target.name}”`, () => {
        this.#reviews
          .save(target, { score: null, body: null, version }, review)
          .catch((error: unknown) => this.#toasts.show(messageOf(error)));
      });
      this.leave();
    } catch (error) {
      if (conflictIn(error)) this.review.reload();
      this.problem.set(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }

  /** To where it was rated. */
  protected leave(): void {
    void this.#router.navigate(this.link().path, { replaceUrl: true });
  }
}
