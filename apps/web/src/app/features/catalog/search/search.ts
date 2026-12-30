import { HttpClient, httpResource } from '@angular/common/http';
import {
  Component,
  computed,
  DestroyRef,
  effect,
  type ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import {
  groupVersions,
  type People,
  type RecentSearch,
  type RecentSearches,
  type SearchKind,
  type SearchResponse,
} from '@vinlist/shared';
import { Connection } from '../../../core/connection';
import { KeptLists } from '../../../core/kept-lists';
import { onBack } from '../../../core/on-back';
import { LoadMore } from '../../../shared/load-more';
import { SpotifyNotice, LoadError } from '../../../shared/notices';
import { Paged } from '../../../shared/paged';
import { SkeletonRows } from '../../../shared/skeleton';
import { Icon } from '../../../shared/icon';
import { SpotifyCredit } from '../../../shared/spotify';
import { Cover } from '../../../shared/cover';
import { facts, artistNames } from '../../../shared/text';
import { PeopleList } from '../../people/people-list';

const KINDS: { kind: SearchKind; name: string }[] = [
  { kind: 'all', name: 'Todo' },
  { kind: 'albums', name: 'Álbumes' },
  { kind: 'singles', name: 'Sencillos' },
  { kind: 'artists', name: 'Artistas' },
  { kind: 'people', name: 'Personas' },
];
const DEBOUNCE_MS = 350;
const MAX_LENGTH = 100;
/** With a filter, Spotify can answer many pages where nothing matches. */
const MAX_EMPTY_PAGES = 3;

@Component({
  selector: 'app-search',
  imports: [
    SpotifyNotice,
    SpotifyCredit,
    LoadError,
    LoadMore,
    PeopleList,
    SkeletonRows,
    Icon,
    RouterLink,
    Cover,
  ],
  templateUrl: './search.html',
})
export class Search {
  /** The search is in the address, so going back from a record keeps it. */
  readonly q = input<string>();
  readonly kind = input<string>();
  readonly artist = input<string>();

  protected readonly kinds = KINDS;
  protected readonly maxLength = MAX_LENGTH;
  protected readonly facts = facts;
  protected readonly artistNames = artistNames;
  protected readonly text = signal('');
  protected readonly artistText = signal('');

  protected readonly query = computed(
    () => ({
      q: (this.q() ?? '').trim().slice(0, MAX_LENGTH),
      kind: KINDS.find(({ kind }) => kind === this.kind())?.kind ?? 'all',
      artist: (this.artist() ?? '').trim().slice(0, MAX_LENGTH),
    }),
    { equal: (a, b) => a.q === b.q && a.kind === b.kind && a.artist === b.artist },
  );

  readonly #results = new Paged<SearchResponse>();
  protected readonly pages = this.#results.pages;
  protected readonly loading = this.#results.loading;
  protected readonly failed = this.#results.failed;
  protected readonly last = this.#results.last;
  /** The results are still the ones of the filter before. */
  readonly #otherKind = signal(false);
  protected readonly filtering = computed(
    () => this.#otherKind() && this.loading() && !this.#results.appending(),
  );
  /** They are not for the filter that is pressed, and the right ones did not arrive. */
  protected readonly outdated = computed(
    () => this.#otherKind() && this.failed() && !this.#results.appending(),
  );
  /** From then on the page never gets so short that the filters move. */
  protected readonly filtered = signal(false);
  /** They are not in the catalog. With an artist to look for, only the music of it matters. */
  protected readonly peopleFound = httpResource<People>(() => {
    const { q, kind, artist } = this.query();
    if (!q || !(kind === 'people' || (kind === 'all' && !artist))) return undefined;
    return { url: '/api/users', params: { q } };
  });
  protected readonly onlyPeople = computed(() => this.query().kind === 'people');
  protected readonly people = computed(() =>
    this.peopleFound.hasValue() ? this.peopleFound.value().people : [],
  );
  /** Null when there is nothing else to load. */
  protected readonly nextOffset = computed(() => {
    const seen = new Set<string>();
    let empty = 0;
    for (const page of this.pages()) {
      const before = seen.size;
      for (const { id } of [...page.artists, ...page.releases]) seen.add(id);
      empty = seen.size > before ? 0 : empty + 1;
    }
    return empty < MAX_EMPTY_PAGES ? (this.last()?.nextOffset ?? null) : null;
  });
  protected readonly spotifyDown = computed(() => this.pages().some((p) => p.spotify === 'down'));
  protected readonly artists = computed(() => [
    ...new Map(this.pages().flatMap((p) => p.artists.map((a) => [a.id, a]))).values(),
  ]);
  protected readonly groups = computed(() =>
    groupVersions(this.pages().flatMap((p) => p.releases)),
  );
  protected readonly count = computed(() => this.artists().length + this.groups().length);
  protected readonly announcement = computed(() => {
    if (this.loading() || (this.onlyPeople() && this.peopleFound.isLoading())) return 'Buscando';
    if (this.onlyPeople() ? !this.peopleFound.hasValue() : this.failed() || !this.last()) return '';
    const n = this.count() + this.people().length;
    return n === 0 ? 'Sin resultados' : n === 1 ? '1 resultado' : `${n} resultados`;
  });

  protected readonly recent = httpResource<RecentSearches>(() => '/api/searches');
  /** Only before writing. Not being able to load them is not a problem to show. */
  protected readonly recentShown = computed(() =>
    this.text() || this.query().q || !this.recent.hasValue() ? [] : this.recent.value().searches,
  );
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  protected readonly connection = inject(Connection);
  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  readonly #kept = inject(KeptLists);
  #debounce: ReturnType<typeof setTimeout> | undefined;
  /** What this page put in the address, to tell it from going back or forward. */
  #sent: string | undefined;
  /** The search of the results, or of the ones that are coming. */
  #asked: { q: string; kind: SearchKind; artist: string } | undefined;

  constructor() {
    let returning = this.#kept.returning();
    this.filtered.set(returning);
    effect(() => {
      const query = this.query();
      untracked(() => {
        // While the person types, the address is always a bit behind the field.
        if (JSON.stringify(query) !== this.#sent) {
          this.text.set(query.q);
          this.artistText.set(query.artist);
        }
        const kept = returning && this.#kept.get<SearchResponse[]>(this.#key());
        returning = false;
        if (kept) {
          this.#results.reset(kept);
          this.#asked = query;
        } else this.search();
      });
    });
    onBack(() => {
      this.recent.reload();
      if (!this.#results.settled()) this.search();
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.#debounce);
      this.#results.stop();
      if (this.#results.settled() && !this.spotifyDown()) {
        this.#kept.keep(this.#key(), this.pages());
      }
    });
  }

  #key(): string {
    return `search:${JSON.stringify(this.query())}`;
  }

  protected onInput(field: 'text' | 'artistText', event: Event): void {
    this[field].set((event.target as HTMLInputElement).value);
    clearTimeout(this.#debounce);
    this.#debounce = setTimeout(() => this.submit(), DEBOUNCE_MS);
  }

  protected submit(kind: SearchKind = this.query().kind): void {
    clearTimeout(this.#debounce);
    if (kind !== this.query().kind) this.filtered.set(true);
    const next = { q: this.text().trim(), kind, artist: this.artistText().trim() };
    this.#sent = JSON.stringify(next);
    void this.#router.navigate([], {
      queryParams: {
        q: next.q || null,
        kind: kind === 'all' ? null : kind,
        artist: next.artist || null,
      },
      // A letter more is not a new page in the history.
      replaceUrl: true,
      scroll: 'manual',
    });
  }

  /** Not each letter: when the person presses Enter or opens a result. */
  protected remember(): void {
    const q = this.text().trim();
    if (!q) return;
    this.#http
      .post('/api/searches', { q, kind: this.query().kind, artist: this.artistText().trim() })
      .subscribe({ next: () => this.recent.reload(), error: () => undefined });
  }

  protected repeat({ q, kind, artist }: RecentSearch): void {
    this.text.set(q);
    this.artistText.set(artist);
    this.submit(kind);
    this.field().nativeElement.focus();
  }

  /** One, or all of them. */
  protected forget(search?: RecentSearch): void {
    const all = this.recent.value()?.searches ?? [];
    this.recent.set({ searches: search ? all.filter(({ id }) => id !== search.id) : [] });
    this.#http
      .delete(search ? `/api/searches/${search.id}` : '/api/searches')
      .subscribe({ error: () => this.recent.reload() });
    this.field().nativeElement.focus();
  }

  protected detail({ kind, artist }: RecentSearch): string {
    const name = kind === 'all' ? '' : KINDS.find((option) => option.kind === kind)?.name;
    return [name, artist && `de ${artist}`].filter(Boolean).join(', ');
  }

  protected clear(): void {
    this.text.set('');
    this.artistText.set('');
    this.submit('all');
  }

  protected retry(): void {
    this.search(this.outdated() ? 0 : (this.nextOffset() ?? 0));
  }

  /** From the start, or the next page when there is something already. */
  protected search(offset = 0): void {
    const query = this.query();
    const { q, kind, artist } = query;
    const before = this.#asked;
    this.#asked = query;
    if (!q || kind === 'people') return this.#results.reset();
    if (offset === 0) {
      const { outdated } = this;
      // Another filter keeps the list until the answer arrives, so the page does not move.
      const otherKind =
        !this.failed() && before?.q === q && before.artist === artist && before.kind !== kind;
      if (!otherKind && (outdated() || !this.spotifyDown())) this.#results.reset();
      this.#otherKind.set(otherKind);
    }
    this.#results.load(
      this.#http.get<SearchResponse>('/api/search', {
        params: { q, kind, offset, ...(artist && kind !== 'artists' && { artist }) },
      }),
      offset > 0,
    );
  }
}
