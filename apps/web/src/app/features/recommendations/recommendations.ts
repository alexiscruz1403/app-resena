import { httpResource } from '@angular/common/http';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import {
  formatScore,
  type GroupRelease,
  type Reason,
  type Recommendation,
  type Recommendations as Answer,
  SCORES_TO_RECOMMEND,
} from '@vynlist/shared';
import { merge } from 'rxjs';
import { Connection } from '../../core/connection';
import { Copies } from '../../core/copies';
import { onBack } from '../../core/on-back';
import { Sync } from '../../core/sync';
import { Cover } from '../../shared/cover';
import { Icon } from '../../shared/icon';
import { LoadError } from '../../shared/notices';
import { SkeletonRows } from '../../shared/skeleton';
import { SpotifyCredit } from '../../shared/spotify';
import { formatRecent, pluralize } from '../../shared/text';

const URL = '/api/recommendations';
const ASK_AGAIN_MS = 10_000;
/** Three minutes: the first list needs many requests, one per second. */
const MAX_ASKS = 18;

interface Row {
  key: string;
  link: string[];
  kind: 'release' | 'artist';
  title: string;
  detail: string;
  note: string;
  cover: string | null;
}

function reasonText(reason: Reason): string {
  switch (reason.type) {
    case 'similar':
      return `Similar a ${reason.artist}`;
    case 'more_from':
      return `Más de ${reason.artist}, que te gusta`;
    case 'genre':
      return `Del género ${reason.genre}`;
  }
}
const recommended = (item: Recommendation): Row => ({
  key: `${item.kind}:${item.id}`,
  link: [`/${item.kind}`, item.id],
  kind: item.kind,
  title: item.title,
  detail:
    item.kind === 'artist'
      ? 'Artista'
      : [item.artists.join(', '), item.year].filter(Boolean).join(', '),
  note: reasonText(item.reason),
  cover: item.cover,
});
const ofGroup = (release: GroupRelease): Row => ({
  key: release.id,
  link: ['/release', release.id],
  kind: 'release',
  title: release.title ?? 'Disco sin título',
  detail: [release.artists.join(', '), release.year].filter(Boolean).join(', '),
  note: `Promedio ${formatScore(release.score)}, ${pluralize(release.count, 'reseña', 'reseñas')}`,
  cover: release.cover,
});

/** What to listen to next. Before five scores, how many are missing and what others like (REC-6). */
@Component({
  selector: 'app-recommendations',
  imports: [Cover, Icon, LoadError, RouterLink, SkeletonRows, SpotifyCredit],
  styles: `
    /* Covers to go through with the finger. With room, all of them in rows. */
    .shelf {
      display: flex;
      margin-inline: -1.25rem;
      gap: 1.125rem;
      padding: 0.25rem 1.25rem 0.5rem;
      overflow-x: auto;
      scroll-padding: 0 1.25rem;
      scroll-snap-type: x proximity;
      scrollbar-width: none;
    }
    .shelf > li {
      flex: 0 0 8.75rem;
      scroll-snap-align: start;
    }
    @media (width >= 700px) {
      .shelf {
        display: grid;
        margin-inline: 0;
        grid-template-columns: repeat(auto-fill, minmax(9.5rem, 1fr));
        gap: 1.75rem 1.5rem;
        padding-inline: 0;
        overflow: visible;
      }
    }
  `,
  templateUrl: './recommendations.html',
})
export class Recommendations {
  protected readonly connection = inject(Connection);
  readonly #sync = inject(Sync);
  readonly #copies = inject(Copies);
  protected readonly answer = httpResource<Answer>(() => URL);
  readonly #asks = signal(0);
  protected readonly late = computed(() => this.#asks() >= MAX_ASKS);
  protected readonly goal = SCORES_TO_RECOMMEND;
  protected readonly steps = Array.from({ length: SCORES_TO_RECOMMEND }, (_, i) => i);

  readonly #value = computed(() => (this.answer.hasValue() ? this.answer.value() : undefined));
  /** Counting what the server does not know yet. */
  protected readonly rated = computed(() => {
    const value = this.#value();
    if (!value || value.status === 'ready') return this.goal;
    const pending = this.#sync.changes().filter(({ kind }) => kind !== 'release');
    const difference = pending.reduce(
      (total, { base, score }) => total + Number(score !== null) - Number(base.score !== null),
      0,
    );
    return Math.min(this.goal, Math.max(0, value.rated + difference));
  });
  protected readonly items = computed(() => {
    const value = this.#value();
    if (value?.status !== 'ready') return [];
    const pending = this.#sync.changes().filter(({ score }) => score !== null);
    return value.items
      .filter(
        (item) =>
          !pending.some(({ kind, id, release }) =>
            item.kind === 'artist'
              ? kind === 'artist' && id === item.id
              : kind === 'recording' && release === item.id,
          ),
      )
      .map(recommended);
  });
  protected readonly group = computed(() => {
    const value = this.#value();
    return value && value.status !== 'ready' ? value.group.map(ofGroup) : [];
  });
  protected readonly rows = computed(() => (this.items().length ? this.items() : this.group()));
  protected readonly withCovers = computed(() => this.rows().some(({ cover }) => cover));
  protected readonly missing = computed(() => {
    if (!this.rated()) return `Con ${this.goal} puntajes te recomendamos música`;
    const missing = this.goal - this.rated();
    return `${missing === 1 ? 'Te falta 1 puntaje' : `Te faltan ${missing} puntajes`} para recibir recomendaciones`;
  });
  protected readonly preparing = computed(() => {
    if (!this.connection.online()) {
      return 'Cuando vuelva la conexión, preparamos tus recomendaciones.';
    }
    return this.late()
      ? 'Está tardando más de lo habitual. Volvé a entrar en un rato.'
      : 'Estamos preparando tus recomendaciones. Puede tardar un par de minutos.';
  });
  protected readonly copied = computed(() => {
    const date = this.#copies.dateOf(URL);
    return date && formatRecent(date);
  });

  constructor() {
    onBack(() => this.answer.reload());
    merge(this.#sync.applied, this.#sync.dropped)
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.answer.reload());
    effect((onCleanup) => {
      if (this.#value()?.status !== 'preparing' || this.answer.isLoading()) return;
      if (!this.connection.online() || this.late()) return;
      const timer = setTimeout(() => {
        untracked(() => this.#asks.update((asks) => asks + 1));
        this.answer.reload();
      }, ASK_AGAIN_MS);
      onCleanup(() => clearTimeout(timer));
    });
  }
}
