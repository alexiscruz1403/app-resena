import { httpResource } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import type { Comment, ReviewPage } from '@vinlist/shared';
import { Reactions } from '../../core/reactions';
import { type Target } from '../../core/changes';
import { Connection } from '../../core/connection';
import { Copies } from '../../core/copies';
import { onBack } from '../../core/on-back';
import { Reviews } from '../../core/reviews';
import { Sync } from '../../core/sync';
import { DetailBar } from '../../shared/detail-bar';
import { Icon } from '../../shared/icon';
import { LoadError, NotFound, OfflineNotice } from '../../shared/notices';
import { SkeletonReviews } from '../../shared/skeleton';
import { SpotifyCredit } from '../../shared/spotify';
import { formatRecent } from '../../shared/text';
import { Toasts } from '../../shared/toasts';
import { DeleteRelease } from './delete-release';
import { Comments } from './comments';
import { Conflict } from './conflict';
import { OnlyYou } from './only-you';
import { ReactionBar } from './reaction-bar';
import { ReviewCard } from './review-card';
import { linkOf, titleOf } from './review-text';

@Component({
  selector: 'app-review',
  imports: [
    Comments,
    Conflict,
    DeleteRelease,
    DetailBar,
    Icon,
    LoadError,
    NotFound,
    OfflineNotice,
    OnlyYou,
    ReactionBar,
    ReviewCard,
    RouterLink,
    SkeletonReviews,
    SpotifyCredit,
  ],
  template: `<div class="page">
    <app-detail-bar otherwise="/" />
    @if (shown(); as r) {
      <h1 class="title-1" tabindex="-1">Reseña</h1>
      @if (offline(); as text) {
        <app-offline-notice [detail]="text" />
      }
      @if (conflict(); as change) {
        <app-conflict [name]="target().name" [change]="change" />
      }
      <section class="glass box grid gap-4" aria-label="Reseña">
        <app-review-card [review]="r" />
        @if (r.hidden) {
          <app-only-you text="Reseña oculta. Solo vos la ves" />
        } @else {
          <app-reaction-bar [review]="r" [alone]="true" />
        }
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
          <app-delete-release #dialog [target]="target()" [current]="r" (deleted)="leave()" />
        }
      </section>
      @if (r.resource.fromSpotify) {
        <app-spotify-credit
          class="text-ink-2"
          text="Portada y datos:"
          [musicbrainz]="r.resource.genres.length > 0"
        />
      }
      <app-comments class="glass box block" [review]="r" (changed)="commented($event)" />
    } @else if (review.isLoading()) {
      <h1 class="sr-only" tabindex="-1">Cargando la reseña</h1>
      <app-skeleton-reviews class="glass box" [count]="1" />
    } @else if (notFound()) {
      <app-not-found
        heading="Esta reseña no está disponible"
        [link]="{ path: '/', text: 'Ir al inicio' }"
      />
    } @else {
      <h1 class="sr-only" tabindex="-1">Reseña</h1>
      <app-load-error
        heading="No pudimos cargar la reseña"
        offlineHeading="Esta reseña necesita conexión"
        offlineDetail="Sin conexión se ven las últimas de tu feed, de los perfiles que seguís y de los discos que guardaste."
        (retry)="review.reload()"
      />
    }
  </div>`,
})
export class Review {
  readonly id = input.required<string>();
  protected readonly review = httpResource<ReviewPage>(
    () => `/api/reviews/${encodeURIComponent(this.id())}`,
  );
  protected readonly notFound = computed(() => [400, 404].includes(this.review.statusCode() ?? 0));
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  readonly #reviews = inject(Reviews);
  readonly #toasts = inject(Toasts);
  readonly #router = inject(Router);
  readonly #reactions = inject(Reactions);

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
  readonly #sync = inject(Sync);
  readonly #copies = inject(Copies);
  readonly #connection = inject(Connection);
  /** With the own changes that the server does not have yet. */
  protected readonly shown = computed(() => {
    const review = this.review.hasValue() ? this.review.value() : undefined;
    if (!review?.isMine) return review;
    const { score, body } = this.#sync.withPending(this.target(), review);
    // The score of a record is not in its own changes: it is an average.
    return { ...review, body, score: review.kind === 'release' ? review.score : score };
  });
  protected readonly conflict = computed(() =>
    this.shown()?.isMine ? this.#sync.conflictOf(this.target()) : undefined,
  );
  protected readonly offline = computed(() => {
    const date = this.#copies.dateOf(`/api/reviews/${encodeURIComponent(this.id())}`);
    if (date) return `Esta reseña se descargó ${formatRecent(date)}.`;
    return this.#connection.online() ? '' : 'Puede haber comentarios más nuevos.';
  });

  constructor() {
    const title = inject(Title);
    onBack(() => this.review.reload());
    this.#sync.dropped.pipe(takeUntilDestroyed()).subscribe(() => this.review.reload());
    this.#reactions.changed.pipe(takeUntilDestroyed()).subscribe(({ id, change }) => {
      if (this.review.hasValue() && id === this.review.value().id) {
        this.review.update((review) => review && { ...review, ...change });
      }
    });
    effect(() => {
      if (!this.review.hasValue()) return;
      const review = this.review.value();
      title.setTitle(`${titleOf(review)}, por ${review.author.name} · Vinlist`);
    });
  }

  protected commented(comments: Comment[]): void {
    this.review.update((review) => review && { ...review, comments });
    this.#reactions.tell(this.review.value()!.id, {
      commentCount: comments.filter((comment) => !comment.hidden).length,
    });
  }

  /** A song or an artist can be undone, so nothing is asked first. */
  protected async remove(dialog: DeleteRelease): Promise<void> {
    const review = this.shown()!;
    if (review.kind === 'release') return dialog.open();
    const target = this.target();
    this.busy.set(true);
    this.problem.set('');
    const outcome = await this.#reviews.remove(target, review);
    this.busy.set(false);
    if (outcome.status === 'rejected') return this.problem.set(outcome.message);
    if (outcome.status === 'conflict') return;
    const version = outcome.status === 'saved' ? outcome.version : review.version;
    this.#toasts.show(`Borraste tu reseña de “${target.name}”`, () => {
      void this.#reviews.save(target, { score: null, body: null, version }, review);
    });
    this.leave();
  }

  /** To where it was rated. */
  protected leave(): void {
    void this.#router.navigate(this.link().path, { replaceUrl: true });
  }
}
