import { httpResource } from '@angular/common/http';
import { Component, computed, effect, inject, input } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import type { Release as ReleaseData, Track } from '@vynlist/shared';
import { SpotifyNotice, LoadError, NotFound } from '../../../shared/notices';
import { SkeletonDetail } from '../../../shared/skeleton';
import { SpotifyCredit, Player } from '../../../shared/spotify';
import { Cover } from '../../../shared/cover';
import { formatDuration, KIND_NAME } from '../../../shared/text';

@Component({
  selector: 'app-release',
  imports: [
    SpotifyNotice,
    SpotifyCredit,
    LoadError,
    SkeletonDetail,
    NotFound,
    Player,
    RouterLink,
    Cover,
  ],
  templateUrl: './release.html',
})
export class Release {
  readonly id = input.required<string>();
  protected readonly release = httpResource<ReleaseData>(
    () => `/api/resources/release/${encodeURIComponent(this.id())}`,
  );
  protected readonly notFound = computed(() => [400, 404].includes(this.release.statusCode() ?? 0));
  protected readonly formatDuration = formatDuration;

  protected readonly data = computed(() => {
    if (!this.release.hasValue()) return '';
    const { kind, year, genres } = this.release.value();
    return [KIND_NAME[kind], year, ...genres].filter(Boolean).join(', ');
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

  constructor() {
    const title = inject(Title);
    effect(() => {
      if (this.release.hasValue()) title.setTitle(`${this.release.value().title} · Vynlist`);
    });
  }
}
