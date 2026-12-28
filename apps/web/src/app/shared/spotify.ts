import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import type { Reproductor as DatosReproductor } from '@vynlist/shared';
import { Icono } from './icono';

/** Spotify asks for its full logo, in one color over anything that is not black or white. */
@Component({
  selector: 'app-credito-spotify',
  host: { class: 'flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.875rem]' },
  template: `<span>{{ texto() }}</span>
    <picture>
      @if (!enPortada()) {
        <source srcset="/spotify-white.svg" media="(prefers-color-scheme: dark)" />
      }
      <img
        [src]="enPortada() ? '/spotify-white.svg' : '/spotify-black.svg'"
        alt="Spotify"
        width="82"
        height="22"
      />
    </picture>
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
export class CreditoSpotify {
  readonly texto = input('Portadas y datos:');
  readonly enPortada = input(false);
  readonly musicbrainz = input(false);
}

/** Nothing from Spotify is loaded until the person presses the button (LEG-6). */
@Component({
  selector: 'app-reproductor',
  imports: [Icono],
  host: { class: 'grid justify-items-start gap-1.5' },
  template: `@if (datos().incrustado) {
      @if (abierto()) {
        <iframe
          class="w-full rounded-[12px]"
          height="352"
          allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
          [title]="'Reproductor de Spotify: ' + titulo()"
          [src]="direccion()"
        ></iframe>
      } @else {
        <button
          type="button"
          class="btn btn-en-portada"
          [disabled]="!disponible()"
          (click)="abierto.set(true)"
        >
          <app-icono nombre="play" [medida]="18" />Escuchar 30 segundos
        </button>
        @if (!disponible()) {
          <small class="text-[0.875rem] text-tenue">El audio vuelve cuando responda Spotify</small>
        }
      }
    }
    <a class="enlace" [href]="datos().enlace" target="_blank" rel="noopener">
      Abrir en Spotify<app-icono nombre="fuera" [medida]="14" />
    </a>`,
})
export class Reproductor {
  readonly datos = input.required<DatosReproductor>();
  readonly titulo = input.required<string>();
  readonly disponible = input(true);
  /** Another record closes it. */
  protected readonly abierto = linkedSignal({
    source: () => this.datos().enlace,
    computation: () => false,
  });

  readonly #sanitizer = inject(DomSanitizer);
  protected readonly direccion = computed(() => {
    const url = this.datos().incrustado;
    return url?.startsWith('https://open.spotify.com/embed/')
      ? this.#sanitizer.bypassSecurityTrustResourceUrl(url)
      : null;
  });
}
