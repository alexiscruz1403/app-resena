import { httpResource } from '@angular/common/http';
import { Component, computed, inject, output, effect } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import {
  applyChanges,
  type CurrentRelease,
  type OwnRelease,
  type Release,
  type ResourceReviews,
} from '@vynlist/shared';
import { merge } from 'rxjs';
import { onBack } from '../../core/on-back';
import { Saved } from '../../core/saved';
import { Sync } from '../../core/sync';
import { Cover } from '../../shared/cover';
import { KIND_NAME } from '../../shared/text';
import { GroupScore } from '../reviews/group-score';
import { MyScore } from '../reviews/my-score';
import { ownProgress, placeOf } from '../reviews/review-text';
import { Vinyl } from '../reviews/vinyl';

/** The record the person was rating, to go on with it. Nothing when there is none. */
@Component({
  selector: 'app-current-record',
  imports: [Cover, GroupScore, MyScore, RouterLink, Vinyl],
  styleUrl: '../../shared/scene.css',
  template: `@if (release.hasValue() && mine()) {
      @let d = release.value();
      <section class="scene" aria-labelledby="current">
        <div class="scene-text">
          <h2 id="current" class="scene-title">
            <a class="hover:underline" [routerLink]="['/release', d.id]">{{ d.title }}</a>
          </h2>
          <div class="flex flex-wrap items-center gap-4">
            <app-cover class="w-24" [url]="cover()" />
            <p class="min-w-0 flex-[1_1_9rem] text-[1.125rem] wrap-anywhere">
              {{ artists() }}
              <small class="block text-[0.9375rem] text-ink-2">{{ facts() }}</small>
            </p>
          </div>
          <div class="numbers">
            <app-my-score
              class="md:sr-only"
              name="Tu puntaje"
              [score]="mine()!.score"
              [detail]="progress()"
            />
            <app-group-score [reviews]="reviews" [mine]="comparable()" />
          </div>
          <div class="flex flex-wrap gap-2.5">
            @if (next(); as song) {
              <a
                class="btn btn-primary min-w-0 py-2 wrap-anywhere"
                [routerLink]="['/release', d.id]"
                [queryParams]="{ song: song.id }"
                >Puntuar “{{ song.title }}”</a
              >
            }
            <a class="btn" [routerLink]="['/release', d.id]">Ver el disco</a>
          </div>
        </div>
        <app-vinyl
          [name]="d.title"
          [scores]="scores()"
          [score]="mine()!.score"
          [progress]="progress()"
        />
      </section>
    } @else if (loading()) {
      <div class="scene after-200ms" aria-hidden="true">
        <div class="scene-text">
          <i class="bone h-14 w-4/5"></i>
          <i class="bone h-5 w-2/5"></i>
          <i class="bone h-12 w-3/5"></i>
        </div>
        <i class="bone aspect-square w-full max-w-88 justify-self-center rounded-full"></i>
      </div>
    }`,
})
export class CurrentRecord {
  /** Whether there is a record. It does not say anything until it is known. */
  readonly found = output<boolean>();
  readonly #sync = inject(Sync);
  readonly #saved = inject(Saved);

  readonly #current = httpResource<CurrentRelease>(() => '/api/me/current');
  readonly #id = computed(() =>
    this.#current.hasValue() ? this.#current.value().releaseId : undefined,
  );
  readonly #url = (path: (id: string) => string) => () => {
    const id = this.#id();
    return id ? path(encodeURIComponent(id)) : undefined;
  };
  protected readonly release = httpResource<Release>(
    this.#url((id) => `/api/resources/release/${id}`),
  );
  readonly #own = httpResource<OwnRelease>(this.#url((id) => `/api/reviews/release/${id}`));
  protected readonly reviews = httpResource<ResourceReviews>(
    this.#url((id) => `/api/resources/release/${id}/reviews`),
  );

  /** With what the server does not have yet. */
  protected readonly mine = computed(() => {
    const id = this.#id();
    if (!id || !this.#own.hasValue()) return undefined;
    const ids = this.#saved.find(id)?.ids ?? [id];
    return applyChanges(this.#own.value(), ids, this.#sync.changes());
  });
  protected readonly loading = computed(
    () => this.#current.isLoading() || this.release.isLoading() || this.#own.isLoading(),
  );
  protected readonly cover = computed(
    () =>
      (this.release.hasValue() && this.release.value().cover) ||
      this.#saved.cover(this.#id() ?? ''),
  );
  protected readonly artists = computed(() =>
    this.release
      .value()!
      .artists.map(({ name }) => name)
      .join(', '),
  );
  protected readonly facts = computed(() => {
    const { kind, year } = this.release.value()!;
    return [KIND_NAME[kind], year].filter(Boolean).join(', ');
  });
  protected readonly progress = computed(() => ownProgress(this.mine()!));
  protected readonly comparable = computed(() => {
    const mine = this.mine()!;
    return mine.rated === mine.total ? mine.score : null;
  });
  readonly #songs = computed(() => {
    const songs = new Map(this.mine()!.songs.map((song) => [placeOf(song), song]));
    return this.release.value()!.tracks.flatMap((track) => {
      const song = songs.get(placeOf(track));
      return song
        ? [
            {
              id: song.trackId,
              score: song.score,
              title: track.title ?? `Canción ${track.position}`,
            },
          ]
        : [];
    });
  });
  protected readonly scores = computed(() => this.#songs().map(({ score }) => score));
  protected readonly next = computed(() => this.#songs().find(({ score }) => score === null));

  constructor() {
    const reload = () => this.#current.reload();
    onBack(() => {
      reload();
      this.release.reload();
      this.#own.reload();
      this.reviews.reload();
    });
    merge(this.#sync.applied, this.#sync.dropped)
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        reload();
        this.#own.reload();
      });
    effect(() => {
      if (this.release.hasValue() && this.mine()) this.found.emit(true);
      else if (!this.loading()) this.found.emit(false);
    });
  }
}
