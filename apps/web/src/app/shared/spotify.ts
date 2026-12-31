import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import type { Player as PlayerData } from '@vinlist/shared';
import { Connection } from '../core/connection';
import { Theme } from '../core/theme';
import { Icon } from './icon';

/** Spotify asks for its full logo, in one color over anything that is not black or white. */
@Component({
  selector: 'app-spotify-credit',
  host: { class: 'flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.875rem]' },
  template: `<span>{{ text() }}</span>
    <img
      [src]="theme.dark() ? '/spotify-white.svg' : '/spotify-black.svg'"
      alt="Spotify"
      width="82"
      height="22"
    />
    @if (musicbrainz()) {
      <span
        >Datos:
        <a
          class="underline underline-offset-4"
          href="https://musicbrainz.org/"
          target="_blank"
          rel="noopener"
          >MusicBrainz</a
        ></span
      >
    }`,
})
export class SpotifyCredit {
  protected readonly theme = inject(Theme);
  readonly text = input('Portadas y datos:');
  readonly musicbrainz = input(false);
}

/** Nothing from Spotify is loaded until the person presses the button (LEG-6). */
@Component({
  selector: 'app-player',
  imports: [Icon],
  host: { class: 'grid justify-items-start gap-1.5' },
  styles: `
    /* Spotify draws what is inside. On a phone it gets almost all the width. */
    .player {
      width: calc(100% + 1rem);
      height: var(--player-height);
      margin-inline: -0.5rem;
      border-radius: 12px;
    }
    @media (width >= 700px) {
      .player {
        width: 100%;
        height: 352px;
        margin-inline: 0;
      }
    }
  `,
  template: `@if (data().embedUrl) {
      @if (open()) {
        <iframe
          class="player"
          [style.--player-height.px]="height()"
          allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
          [title]="'Reproductor de Spotify: ' + title()"
          [src]="src()"
        ></iframe>
      } @else {
        <button type="button" class="btn btn-ink" [disabled]="!!problem()" (click)="open.set(true)">
          <app-icon name="play" [size]="18" />Escuchar 30 segundos
        </button>
        @if (problem(); as text) {
          <small class="text-[0.875rem] text-ink-2">{{ text }}</small>
        }
      }
    }
    <a class="link" [href]="data().url" target="_blank" rel="noopener">
      Abrir en Spotify<app-icon name="external" [size]="14" />
    </a>`,
})
export class Player {
  readonly data = input.required<PlayerData>();
  readonly title = input.required<string>();
  readonly available = input(true);
  readonly #connection = inject(Connection);
  protected readonly problem = computed(() => {
    if (this.#connection.state() === 'offline') return 'El audio necesita conexión';
    return this.available() ? '' : 'El audio vuelve cuando responda Spotify';
  });
  /** How many songs the list of the player has. */
  readonly songs = input(1);
  /** On a phone, its cover and buttons take 204 px and each song 50: the rest scrolls inside. */
  protected readonly height = computed(() => Math.min(520, Math.max(352, 204 + this.songs() * 50)));
  /** Another record closes it. */
  protected readonly open = linkedSignal({
    source: () => this.data().url,
    computation: () => false,
  });

  readonly #sanitizer = inject(DomSanitizer);
  protected readonly src = computed(() => {
    const url = this.data().embedUrl;
    return url?.startsWith('https://open.spotify.com/embed/')
      ? this.#sanitizer.bypassSecurityTrustResourceUrl(url)
      : null;
  });
}
