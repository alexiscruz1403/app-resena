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
  type RecentSearch,
  type RecentSearches,
  type SearchKind,
  type SearchResponse,
} from '@vynlist/shared';
import type { Subscription } from 'rxjs';
import { SpotifyNotice, LoadError } from '../../../shared/notices';
import { SkeletonRows } from '../../../shared/skeleton';
import { Icon } from '../../../shared/icon';
import { SpotifyCredit } from '../../../shared/spotify';
import { Cover } from '../../../shared/cover';
import { facts, artistNames } from '../../../shared/text';

const KINDS: { kind: SearchKind; name: string }[] = [
  { kind: 'all', name: 'Todo' },
  { kind: 'albums', name: 'Álbumes' },
  { kind: 'singles', name: 'Sencillos' },
  { kind: 'artists', name: 'Artistas' },
];
const DEBOUNCE_MS = 350;
const MAX_LENGTH = 100;

@Component({
  selector: 'app-search',
  imports: [SpotifyNotice, SpotifyCredit, LoadError, SkeletonRows, Icon, RouterLink, Cover],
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

  protected readonly pages = signal<SearchResponse[]>([]);
  protected readonly loading = signal(false);
  protected readonly failed = signal(false);
  protected readonly last = computed(() => this.pages().at(-1));
  protected readonly spotifyDown = computed(() => this.pages().some((p) => p.spotify === 'down'));
  protected readonly artists = computed(() => [
    ...new Map(this.pages().flatMap((p) => p.artists.map((a) => [a.id, a]))).values(),
  ]);
  protected readonly groups = computed(() =>
    groupVersions(this.pages().flatMap((p) => p.releases)),
  );
  protected readonly count = computed(() => this.artists().length + this.groups().length);
  protected readonly announcement = computed(() => {
    if (this.loading()) return 'Buscando';
    if (this.failed() || !this.last()) return '';
    const n = this.count();
    return n === 0 ? 'Sin resultados' : n === 1 ? '1 resultado' : `${n} resultados`;
  });

  protected readonly recent = httpResource<RecentSearches>(() => '/api/searches');
  /** Only before writing. Not being able to load them is not a problem to show. */
  protected readonly recentShown = computed(() =>
    this.text() || this.query().q || !this.recent.hasValue() ? [] : this.recent.value().searches,
  );
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  #request: Subscription | undefined;
  #debounce: ReturnType<typeof setTimeout> | undefined;
  /** What this page put in the address, to tell it from going back or forward. */
  #sent: string | undefined;

  constructor() {
    effect(() => {
      const query = this.query();
      untracked(() => {
        // While the person types, the address is always a bit behind the field.
        if (JSON.stringify(query) !== this.#sent) {
          this.text.set(query.q);
          this.artistText.set(query.artist);
        }
        this.search();
      });
    });
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.#debounce);
      this.#request?.unsubscribe();
    });
  }

  protected onInput(field: 'text' | 'artistText', event: Event): void {
    this[field].set((event.target as HTMLInputElement).value);
    clearTimeout(this.#debounce);
    this.#debounce = setTimeout(() => this.submit(), DEBOUNCE_MS);
  }

  protected submit(kind: SearchKind = this.query().kind): void {
    clearTimeout(this.#debounce);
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

  /** From the start, or the next page when there is something already. */
  protected search(offset = 0): void {
    this.#request?.unsubscribe();
    const { q, kind, artist } = this.query();
    this.failed.set(false);
    if (offset === 0 && !this.spotifyDown()) this.pages.set([]);
    if (!q) {
      this.pages.set([]);
      this.loading.set(false);
      return;
    }
    this.loading.set(true);
    this.#request = this.#http
      .get<SearchResponse>('/api/search', {
        params: {
          q,
          kind,
          offset,
          ...(artist && kind !== 'artists' && { artist }),
        },
      })
      .subscribe({
        next: (page) => {
          this.pages.update((previous) => (offset === 0 ? [page] : [...previous, page]));
          this.loading.set(false);
        },
        error: () => {
          this.failed.set(true);
          this.loading.set(false);
        },
      });
  }
}
