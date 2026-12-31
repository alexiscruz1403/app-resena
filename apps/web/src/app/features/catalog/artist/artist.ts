import { HttpClient, httpResource } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import type {
  Artist as ArtistData,
  Discography,
  OwnArtist,
  ReleaseKind,
  ResourceReviews,
} from '@vinlist/shared';
import { finalize, forkJoin, type Observable } from 'rxjs';
import { KeptLists } from '../../../core/kept-lists';
import type { Target } from '../../../core/changes';
import { onBack } from '../../../core/on-back';
import { Reviews } from '../../../core/reviews';
import { Sync } from '../../../core/sync';
import { LoadMore } from '../../../shared/load-more';
import { SpotifyNotice, LoadError, NotFound } from '../../../shared/notices';
import { Paged } from '../../../shared/paged';
import { ResourceFacts } from '../../../shared/resource-facts';
import { SkeletonDetail, SkeletonRows } from '../../../shared/skeleton';
import { Icon } from '../../../shared/icon';
import { SpotifyCredit, Player } from '../../../shared/spotify';
import { Cover } from '../../../shared/cover';
import { DetailBar, REFRESH_FAILED } from '../../../shared/detail-bar';
import { facts } from '../../../shared/text';
import { Toasts } from '../../../shared/toasts';
import { BestReviews } from '../../reviews/best-reviews';
import { GroupScore } from '../../reviews/group-score';
import { MyScore } from '../../reviews/my-score';
import { RatingCard } from '../../reviews/rating-card';
import { OwnError } from '../../reviews/own-error';

const FILTERS: { kind: ReleaseKind | undefined; name: string }[] = [
  { kind: undefined, name: 'Todos' },
  { kind: 'album', name: 'Álbumes' },
  { kind: 'ep', name: 'EP' },
  { kind: 'single', name: 'Sencillos' },
  { kind: 'other', name: 'Otros' },
];

@Component({
  selector: 'app-artist',
  imports: [
    BestReviews,
    DetailBar,
    GroupScore,
    SpotifyNotice,
    SpotifyCredit,
    LoadError,
    LoadMore,
    MyScore,
    OwnError,
    RatingCard,
    ResourceFacts,
    SkeletonDetail,
    SkeletonRows,
    Icon,
    NotFound,
    Player,
    RouterLink,
    Cover,
  ],
  styleUrl: '../../../shared/scene.css',
  templateUrl: './artist.html',
})
export class Artist {
  readonly id = input.required<string>();
  /** The filter is in the address, so going back keeps it. */
  readonly kind = input<string>();

  readonly #lists = inject(KeptLists);
  readonly #returning = this.#lists.returning();
  /** What was here before opening a record, when the person goes back. */
  readonly #keptArtist = linkedSignal<string, ArtistData | undefined>({
    source: this.id,
    computation: (id) =>
      this.#returning ? this.#lists.get<ArtistData>(`artist:${id}`) : undefined,
  });
  protected readonly artist = httpResource<ArtistData>(() =>
    this.#keptArtist() ? undefined : `/api/resources/artist/${encodeURIComponent(this.id())}`,
  );
  protected readonly data = computed(
    () => this.#keptArtist() ?? (this.artist.hasValue() ? this.artist.value() : undefined),
  );
  /** Apart from the details, which are the same for everybody. */
  protected readonly own = httpResource<OwnArtist>(
    () => `/api/reviews/artist/${encodeURIComponent(this.id())}`,
  );
  /** What the others think. */
  protected readonly reviews = httpResource<ResourceReviews>(
    () => `/api/resources/artist/${encodeURIComponent(this.id())}/reviews`,
  );
  /** Undefined while it loads or when it fails. */
  protected readonly mine = computed(() =>
    this.own.hasValue()
      ? this.#sync.withPending({ kind: 'artist', id: this.id() }, this.own.value())
      : undefined,
  );
  readonly #sync = inject(Sync);
  protected readonly target = computed<Target>(() => ({
    kind: 'artist',
    id: this.id(),
    name: this.data()?.name ?? '',
  }));
  protected readonly songs = computed(() => {
    const count = this.mine()?.songs.count;
    if (!count) return 'Sin puntuar';
    return count === 1 ? 'Una canción puntuada' : `Promedio de tus ${count} canciones`;
  });
  protected readonly chosen = computed(
    () => FILTERS.find((filter) => filter.kind === this.kind())?.kind,
  );

  /** From then on the list never gets so short that the filters move. */
  protected readonly filtered = signal(this.#returning);

  protected readonly list = new Paged<Discography>();
  /** A release that changes page while the person reads does not show twice. */
  protected readonly releases = computed(() => [
    ...new Map(
      this.list
        .pages()
        .flatMap((page) => page.releases)
        .map((release) => [release.id, release]),
    ).values(),
  ]);
  protected readonly more = computed(() => {
    const last = this.list.last();
    return !!last && last.page < last.pages;
  });
  protected readonly progress = computed(() => {
    const total = this.list.last()?.total ?? 0;
    return `${this.more() ? this.releases().length : total} de ${total} ${total === 1 ? 'disco' : 'discos'}`;
  });

  protected readonly notFound = computed(() => [400, 404].includes(this.artist.statusCode() ?? 0));
  protected readonly filters = computed(() => {
    const counts = this.list.last()?.counts;
    return FILTERS.map(({ kind, name }) => ({
      kind,
      name,
      count: counts?.[kind ?? 'all'] ?? 0,
    })).filter(({ kind, count }) => kind !== 'other' || count > 0);
  });
  protected readonly facts = facts;

  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  readonly #toasts = inject(Toasts);
  readonly #destroy = inject(DestroyRef);
  protected readonly refreshing = signal(false);

  constructor() {
    inject(Reviews)
      .saved.pipe(takeUntilDestroyed())
      .subscribe(({ target, result }) => {
        if (target.kind === 'artist' && target.id === this.id() && result.artist) {
          this.own.set(result.artist);
          this.reviews.reload();
        }
      });
    this.#sync.dropped.pipe(takeUntilDestroyed()).subscribe(() => this.own.reload());
    onBack(() => {
      this.own.reload();
      this.reviews.reload();
    });
    const title = inject(Title);
    // The resource is already empty when the page is destroyed.
    let artist: ArtistData | undefined;
    let reviews: ResourceReviews | undefined;
    effect(() => {
      reviews = this.reviews.hasValue() ? this.reviews.value() : undefined;
    });
    effect(() => {
      artist = this.data();
      if (artist) title.setTitle(`${artist.name} · Vinlist`);
    });

    const key = () => `releases:${this.id()}:${this.chosen() ?? 'all'}`;
    let returning = this.#returning;
    let shown: string | undefined;
    effect(() => {
      const id = this.id();
      const current = key();
      untracked(() => {
        const kept = returning ? this.#lists.get<Discography[]>(current) : undefined;
        returning = false;
        if (kept) {
          this.list.reset(kept);
          const reviews = this.#lists.get<ResourceReviews>(`top:${id}`);
          if (reviews) {
            // They take the place they had, and then get up to date.
            this.reviews.set(reviews);
            this.reviews.reload();
          }
        } else {
          // Another filter keeps the list until the answer arrives. Another artist does not.
          if (shown !== id) this.list.reset();
          this.load();
        }
        shown = id;
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.list.stop();
      if (artist?.id === this.id() && artist.spotify !== 'down') {
        this.#lists.keep(`artist:${artist.id}`, artist);
      }
      if (reviews) this.#lists.keep(`top:${this.id()}`, reviews);
      const pages = this.list.pages();
      if (this.list.settled() && pages.every((p) => p.spotify !== 'down' && !p.partial)) {
        this.#lists.keep(key(), pages);
      }
    });
  }

  /** From the start, or one more page. */
  protected load(page = 1): void {
    this.list.load(this.#page(page), page > 1);
  }

  #page(page: number): Observable<Discography> {
    const kind = this.chosen();
    return this.#http.get<Discography>(`/api/artists/${encodeURIComponent(this.id())}/releases`, {
      params: { ...(kind && { kind }), page },
    });
  }

  /** After a failure. */
  protected reload(): void {
    if (this.#keptArtist()) this.#keptArtist.set(undefined);
    else this.artist.reload();
    this.load();
  }

  /** Everything again. What there was stays until it arrives, and also if it fails. */
  protected refresh(): void {
    const id = this.id();
    const kind = this.chosen();
    const path = encodeURIComponent(id);
    this.refreshing.set(true);
    forkJoin({
      artist: this.#http.get<ArtistData>(`/api/resources/artist/${path}`),
      own: this.#http.get<OwnArtist>(`/api/reviews/artist/${path}`),
      reviews: this.#http.get<ResourceReviews>(`/api/resources/artist/${path}/reviews`),
      page: this.#page(1),
    })
      .pipe(
        takeUntilDestroyed(this.#destroy),
        finalize(() => this.refreshing.set(false)),
      )
      .subscribe({
        next: ({ artist, own, reviews, page }) => {
          if (id !== this.id()) return;
          if (this.#keptArtist()) this.#keptArtist.set(artist);
          else this.artist.set(artist);
          this.own.set(own);
          this.reviews.set(reviews);
          // Another filter already asked for its own list.
          if (kind === this.chosen()) this.list.reset([page]);
        },
        error: () => this.#toasts.show(REFRESH_FAILED),
      });
  }

  protected choose(kind: ReleaseKind | undefined): void {
    this.filtered.set(true);
    // Going back leaves the artist, instead of going through each filter.
    void this.#router.navigate([], {
      queryParams: { kind },
      replaceUrl: true,
      scroll: 'manual',
    });
  }
}
