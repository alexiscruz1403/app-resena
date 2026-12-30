import { httpResource } from '@angular/common/http';
import { Component, computed, inject, viewChild } from '@angular/core';
import type { Followers, People } from '@vynlist/shared';
import { Connection } from '../../core/connection';
import { KeptLists } from '../../core/kept-lists';
import { Session } from '../../core/session';
import { LoadError, OfflineNotice } from '../../shared/notices';
import { SkeletonRows } from '../../shared/skeleton';
import { formatRecent } from '../../shared/text';
import { PeopleList } from '../people/people-list';
import { ReviewFeed } from '../reviews/review-feed';

@Component({
  selector: 'app-feed',
  imports: [LoadError, OfflineNotice, PeopleList, ReviewFeed, SkeletonRows],
  template: `<div class="page">
    <h1 class="title-1" tabindex="-1">Feed</h1>
    @if (offline(); as text) {
      <app-offline-notice [detail]="text" />
    }
    <app-review-feed url="/api/feed" [returning]="returning">
      <p class="max-w-[55ch]">{{ explanation() }}</p>
    </app-review-feed>
    @if (empty()) {
      @if (suggestions.hasValue()) {
        @if (suggestions.value().people.length) {
          <section class="glass box">
            <h2 class="title-2 mb-3.5">Personas para seguir</h2>
            <app-people-list [people]="suggestions.value().people" />
          </section>
        }
      } @else if (suggestions.isLoading()) {
        <app-skeleton-rows [count]="3" [coverSize]="2.75" />
      } @else {
        <app-load-error heading="No pudimos cargar a quién seguir" (retry)="suggestions.reload()" />
      }
    }
  </div>`,
})
export class Feed {
  readonly #me = inject(Session).me;
  protected readonly returning = inject(KeptLists).returning();
  private readonly reviews = viewChild.required(ReviewFeed);
  readonly #connection = inject(Connection);
  protected readonly offline = computed(() => {
    const date = this.reviews().copied();
    if (date) return `Estas reseñas se descargaron ${formatRecent(date)}.`;
    return this.#connection.online() ? '' : 'Puede haber reseñas más nuevas.';
  });
  protected readonly empty = computed(() => this.reviews().empty());

  protected readonly suggestions = httpResource<People>(() =>
    this.empty() ? '/api/users' : undefined,
  );
  readonly #following = httpResource<Followers>(() =>
    this.empty() ? `/api/profiles/${this.#me()?.username}/following` : undefined,
  );
  protected readonly explanation = computed(() =>
    this.#following.hasValue() && this.#following.value().people.length
      ? 'Las personas que seguís todavía no publicaron reseñas.'
      : 'Todavía no seguís a nadie. Acá vas a ver las reseñas de las personas que sigas.',
  );
}
