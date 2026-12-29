import { httpResource } from '@angular/common/http';
import {
  Component,
  computed,
  effect,
  type ElementRef,
  inject,
  input,
  linkedSignal,
  viewChild,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, RouterLink } from '@angular/router';
import {
  type Artist as ArtistData,
  type Discography,
  RELEASES_PER_PAGE,
  type ReleaseKind,
} from '@vynlist/shared';
import { SpotifyNotice, LoadError, NotFound } from '../../../shared/notices';
import { SkeletonDetail, SkeletonRows } from '../../../shared/skeleton';
import { Icon } from '../../../shared/icon';
import { SpotifyCredit, Player } from '../../../shared/spotify';
import { Cover } from '../../../shared/cover';
import { facts } from '../../../shared/text';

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
    SpotifyNotice,
    SpotifyCredit,
    LoadError,
    SkeletonDetail,
    SkeletonRows,
    Icon,
    NotFound,
    Player,
    RouterLink,
    Cover,
  ],
  templateUrl: './artist.html',
})
export class Artist {
  readonly id = input.required<string>();
  /** The filter and the page are in the address, so going back keeps them. */
  readonly kind = input<string>();
  readonly page = input<string>();

  protected readonly artist = httpResource<ArtistData>(
    () => `/api/resources/artist/${encodeURIComponent(this.id())}`,
  );
  protected readonly chosen = computed(
    () => FILTERS.find((filter) => filter.kind === this.kind())?.kind,
  );
  protected readonly releases = httpResource<Discography>(() => ({
    url: `/api/artists/${encodeURIComponent(this.id())}/releases`,
    params: {
      ...(this.chosen() && { kind: this.chosen()! }),
      page: Math.max(1, Math.trunc(Number(this.page())) || 1),
    },
  }));

  /** The page before stays while the next one loads, or if it fails. */
  protected readonly list = linkedSignal<
    { id: string; data: Discography | undefined },
    { id: string; data: Discography | undefined }
  >({
    source: () => ({
      id: this.id(),
      data: this.releases.hasValue() ? this.releases.value() : undefined,
    }),
    computation: (next, previous) =>
      next.data || previous?.value.id !== next.id ? next : previous.value,
  });

  protected readonly notFound = computed(() => [400, 404].includes(this.artist.statusCode() ?? 0));
  protected readonly filters = computed(() => {
    const counts = this.list().data?.counts;
    return FILTERS.map(({ kind, name }) => ({
      kind,
      name,
      count: counts?.[kind ?? 'all'] ?? 0,
    })).filter(({ kind, count }) => kind !== 'other' || count > 0);
  });
  protected readonly range = computed(() => {
    const data = this.list().data;
    if (!data) return '';
    const start = (data.page - 1) * RELEASES_PER_PAGE;
    return `${start + 1} a ${start + data.releases.length} de ${data.total}`;
  });
  protected readonly facts = facts;

  private readonly heading = viewChild<ElementRef<HTMLElement>>('discography');
  readonly #router = inject(Router);

  constructor() {
    const title = inject(Title);
    effect(() => {
      if (this.artist.hasValue()) title.setTitle(`${this.artist.value().name} · Vynlist`);
    });
  }

  protected async goTo(kind: ReleaseKind | undefined, page: number): Promise<void> {
    const changesPage = kind === this.chosen();
    await this.#router.navigate([], {
      queryParams: { kind, page: page > 1 ? page : null },
    });
    // The new page starts at its title, not where the button was.
    if (changesPage) this.heading()?.nativeElement.focus();
  }
}
