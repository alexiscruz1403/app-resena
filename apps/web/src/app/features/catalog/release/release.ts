import { HttpClient, httpResource } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  Injector,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import {
  applyChanges,
  formatScore,
  type OwnRelease,
  type OwnSong,
  type Release as ReleaseData,
  type ResourceReviews,
  type Track,
} from '@vinlist/shared';
import { finalize, forkJoin } from 'rxjs';
import { type Content, keyOf, type Target } from '../../../core/changes';
import { Connection } from '../../../core/connection';
import { Copies } from '../../../core/copies';
import { onBack } from '../../../core/on-back';
import { Reviews } from '../../../core/reviews';
import { Saved } from '../../../core/saved';
import { Sync } from '../../../core/sync';
import { Cover } from '../../../shared/cover';
import { DetailBar, REFRESH_FAILED } from '../../../shared/detail-bar';
import { mediaQuery, WIDE } from '../../../shared/media';
import { LoadError, NotFound, OfflineNotice, SpotifyNotice } from '../../../shared/notices';
import { ResourceFacts } from '../../../shared/resource-facts';
import { SkeletonDetail } from '../../../shared/skeleton';
import { Player, SpotifyCredit } from '../../../shared/spotify';
import { formatDuration, formatRecent, KIND_NAME } from '../../../shared/text';
import { Toasts } from '../../../shared/toasts';
import { BestReviews } from '../../reviews/best-reviews';
import { GroupScore } from '../../reviews/group-score';
import { MyScore } from '../../reviews/my-score';
import { OwnError } from '../../reviews/own-error';
import { RatingCard } from '../../reviews/rating-card';
import { RatingSheet } from '../../reviews/rating-sheet';
import { ReleaseText } from '../../reviews/release-text';
import { ownProgress, placeOf } from '../../reviews/review-text';
import { Vinyl } from '../../reviews/vinyl';
import { SaveButton } from '../../saved/save-button';

@Component({
  selector: 'app-release',
  imports: [
    BestReviews,
    DetailBar,
    GroupScore,
    SpotifyNotice,
    SpotifyCredit,
    LoadError,
    MyScore,
    OfflineNotice,
    OwnError,
    RatingCard,
    RatingSheet,
    ReleaseText,
    ResourceFacts,
    SaveButton,
    SkeletonDetail,
    NotFound,
    Player,
    RouterLink,
    Cover,
    Vinyl,
  ],
  styleUrls: ['../../../shared/scene.css', './release.css'],
  templateUrl: './release.html',
})
export class Release {
  readonly id = input.required<string>();
  /** In the address: the song to rate, when coming from its review. */
  readonly song = input<string>();

  protected readonly release = httpResource<ReleaseData>(
    () => `/api/resources/release/${encodeURIComponent(this.id())}`,
  );
  /** Apart from the details, which are the same for everybody. */
  protected readonly own = httpResource<OwnRelease>(
    () => `/api/reviews/release/${encodeURIComponent(this.id())}`,
  );
  /** What the others think. */
  protected readonly reviews = httpResource<ResourceReviews>(
    () => `/api/resources/release/${encodeURIComponent(this.id())}/reviews`,
  );
  readonly #sync = inject(Sync);
  readonly #saved = inject(Saved);
  readonly #copies = inject(Copies);
  protected readonly connection = inject(Connection);
  /** Undefined while it loads or when it fails. With what the server does not have yet. */
  protected readonly mine = computed(() => {
    if (!this.own.hasValue()) return undefined;
    const ids = this.#saved.find(this.id())?.ids ?? [this.id()];
    return applyChanges(this.own.value(), ids, this.#sync.changes());
  });
  protected readonly cover = computed(
    () => (this.release.hasValue() && this.release.value().cover) || this.#saved.cover(this.id()),
  );
  /** What a person can do now, and how old is what they see (OFF-7). */
  protected readonly offline = computed(() => {
    const url = `/api/resources/release/${encodeURIComponent(this.id())}/reviews`;
    const date = this.#copies.dateOf(url);
    if (date) {
      return `Podés puntuar igual. Las reseñas y el promedio son de: ${formatRecent(date)}.`;
    }
    if (this.connection.online()) return '';
    return this.#saved.find(this.id())
      ? 'Podés puntuar igual.'
      : 'Podés puntuar mientras no salgas de esta página. El disco no está guardado.';
  });
  protected readonly notFound = computed(() => [400, 404].includes(this.release.statusCode() ?? 0));
  protected readonly formatDuration = formatDuration;
  protected readonly format = formatScore;
  protected readonly placeOf = placeOf;
  protected readonly wide = mediaQuery(WIDE);

  private readonly card = viewChild(RatingCard);
  private readonly sheet = viewChild(RatingSheet);
  readonly #injector = inject(Injector);
  readonly #toasts = inject(Toasts);
  readonly #reviews = inject(Reviews);

  protected readonly kindName = KIND_NAME;
  protected readonly progress = computed(() => {
    const mine = this.mine();
    return mine ? ownProgress(mine) : '';
  });

  /** A partial score is not compared with the ones of whole records. */
  protected readonly comparable = computed(() => {
    const mine = this.mine();
    return mine && mine.rated === mine.total ? mine.score : null;
  });

  /** Songs by disc: the numbers start again in each one. */
  protected readonly parts = computed(() => {
    const parts = new Map<number, Track[]>();
    if (this.release.hasValue()) {
      for (const track of this.release.value().tracks) {
        parts.set(track.disc, [...(parts.get(track.disc) ?? []), track]);
      }
    }
    return [...parts].map(([disc, tracks]) => ({ disc, tracks }));
  });

  /** What the person has in each song, by its place in the record. */
  protected readonly songs = computed(
    () => new Map<string, OwnSong>(this.mine()?.songs.map((song) => [placeOf(song), song])),
  );
  /** The ones that can be rated. */
  readonly #tracks = computed(() =>
    this.release.hasValue()
      ? this.release.value().tracks.filter((track) => this.songs().has(placeOf(track)))
      : [],
  );
  /** For the drawing: with the one that is changing now, before it is saved. */
  protected readonly scores = computed(() => {
    const chosen = this.wide() ? this.chosen() : undefined;
    return this.#tracks().map((track) =>
      track === chosen && this.card()
        ? this.card()!.score()
        : this.songs().get(placeOf(track))!.score,
    );
  });
  protected readonly current = computed(() =>
    this.wide() ? this.#tracks().indexOf(this.chosen()!) : undefined,
  );
  /** At first, the one without a score. It does not jump when that one is rated. */
  readonly #picked = linkedSignal<{ id: string; tracks: Track[] }, string | undefined>({
    source: () => ({ id: this.id(), tracks: this.#tracks() }),
    computation: ({ id, tracks }, previous) => {
      if (previous?.source.id === id && previous.value) return previous.value;
      const pending = tracks.find((track) => this.songs().get(placeOf(track))!.score === null);
      const first = pending ?? tracks[0];
      return first && placeOf(first);
    },
  });
  protected readonly chosen = computed(() =>
    this.#tracks().find((track) => placeOf(track) === this.#picked()),
  );
  readonly #next = computed(() => {
    const tracks = this.#tracks();
    const chosen = this.chosen();
    if (!chosen) return undefined;
    const at = tracks.indexOf(chosen);
    const here = this.songs().get(placeOf(chosen))!.trackId;
    return [...tracks.slice(at + 1), ...tracks.slice(0, at)].find((track) => {
      const song = this.songs().get(placeOf(track))!;
      return song.score === null && song.trackId !== here;
    });
  });
  protected readonly hasNext = computed(() => this.#next() !== undefined);
  protected readonly sheetOpen = signal(false);

  /** What the card needs to know of the chosen song. */
  protected readonly rating = computed(() => {
    const track = this.chosen();
    const song = track && this.songs().get(placeOf(track));
    if (!song) return undefined;
    const total = this.#tracks().filter(({ disc }) => disc === track.disc).length;
    const duration = track.durationMs ? `, ${formatDuration(track.durationMs)}` : '';
    const heading = this.titleOf(track);
    return {
      heading,
      detail: `Canción ${track.position} de ${total}${duration}`,
      target: {
        kind: 'recording',
        id: song.trackId,
        name: heading,
        release: this.id(),
      } satisfies Target,
      song,
    };
  });
  protected readonly target = computed<Target>(() => ({
    kind: 'release',
    id: this.id(),
    name: this.release.hasValue() ? this.release.value().title : '',
  }));

  readonly #http = inject(HttpClient);
  readonly #destroy = inject(DestroyRef);
  protected readonly refreshing = signal(false);

  constructor() {
    const title = inject(Title);
    const router = inject(Router);
    effect(() => {
      if (this.release.hasValue()) title.setTitle(`${this.release.value().title} · Vinlist`);
    });
    this.#reviews.saved.pipe(takeUntilDestroyed()).subscribe(({ target, result }) => {
      const release = target.kind === 'release' ? target.id : target.release;
      if (release !== this.id() || !result.release) return;
      this.own.set(result.release);
      this.reviews.reload();
    });
    this.#sync.dropped.pipe(takeUntilDestroyed()).subscribe(() => this.own.reload());
    onBack(() => {
      this.release.reload();
      this.own.reload();
      this.reviews.reload();
    });
    effect(() => {
      const wanted = this.song();
      const sheet = this.sheet();
      if (!wanted || !this.#tracks().length || (!this.wide() && !sheet)) return;
      const track = this.#tracks().find(
        (track) => this.songs().get(placeOf(track))!.trackId === wanted,
      );
      untracked(() => {
        if (track) this.choose(track);
        // Coming back to this page does not open it again.
        void router.navigate([], { queryParams: {}, replaceUrl: true });
      });
    });
  }

  /** Everything again. What there was stays until it arrives, and also if it fails. */
  protected refresh(): void {
    const id = this.id();
    const path = encodeURIComponent(id);
    this.refreshing.set(true);
    forkJoin({
      release: this.#http.get<ReleaseData>(`/api/resources/release/${path}`),
      own: this.#http.get<OwnRelease>(`/api/reviews/release/${path}`),
      reviews: this.#http.get<ResourceReviews>(`/api/resources/release/${path}/reviews`),
    })
      .pipe(
        takeUntilDestroyed(this.#destroy),
        finalize(() => this.refreshing.set(false)),
      )
      .subscribe({
        next: ({ release, own, reviews }) => {
          if (id !== this.id()) return;
          this.release.set(release);
          this.own.set(own);
          this.reviews.set(reviews);
        },
        error: () => this.#toasts.show(REFRESH_FAILED),
      });
  }

  protected titleOf(track: Track): string {
    return track.title ?? `Canción ${track.position}`;
  }

  protected choose(track: Track): void {
    if (this.wide()) void this.card()?.flush();
    this.#show(track);
  }

  #show(track: Track): void {
    this.#picked.set(placeOf(track));
    if (!this.wide()) {
      this.sheetOpen.set(true);
      this.sheet()?.open();
    }
    afterNextRender(() => this.card()?.focus(), { injector: this.#injector });
  }

  /** Saved: on to the next one without a score. */
  protected done(): void {
    const next = this.#next();
    // The card still has what was just saved: there is nothing to flush.
    if (next) this.#show(next);
    else if (!this.wide()) this.sheet()?.close();
  }

  /** Closing the sheet does not save, but what was written is one press away. */
  protected closed(): void {
    const draft = this.card()?.draft();
    const track = this.chosen();
    const target = this.rating()?.target;
    if (draft && track && target) this.#offerDraft(draft, track, target);
  }

  #offerDraft(draft: Content, track: Track, target: Target): void {
    this.#toasts.show(`No guardaste “${target.name}”`, () => {
      this.#reviews.drafts.set(keyOf(target), draft);
      this.#show(track);
    });
  }
}
