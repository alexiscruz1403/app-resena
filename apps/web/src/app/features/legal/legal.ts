import { Location } from '@angular/common';
import { Component, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { type LegalText, PRIVACY, TERMS, UPDATED } from './texts';

@Component({
  selector: 'app-legal-text',
  template: `<article class="grid gap-6 gutter py-8 *:max-w-[65ch]">
    <h1 class="title-1">{{ text().title }}</h1>
    <p class="text-[0.875rem] text-ink-2">{{ updated }}</p>
    <p class="quote">{{ text().summary }}</p>
    @for (section of text().sections; track section.heading) {
      <section class="grid gap-2.5">
        <h2 class="title-2">{{ section.heading }}</h2>
        @for (part of section.content; track $index) {
          @if (isList(part)) {
            <ul class="bullets">
              @for (point of part; track $index) {
                <li>{{ point }}</li>
              }
            </ul>
          } @else {
            <p class="wrap-anywhere">{{ part }}</p>
          }
        }
      </section>
    }
    <div class="flex flex-wrap gap-2.5">
      <button type="button" class="btn btn-primary" (click)="back()">Volver</button>
      <ng-content />
    </div>
  </article>`,
  styles: `
    .bullets {
      display: grid;
      gap: 0.375rem;
      padding-left: 1.25rem;
      list-style: disc;
    }
  `,
})
export class LegalPage {
  readonly text = input.required<LegalText>();
  protected readonly updated = UPDATED;
  protected readonly isList = (part: string | string[]): part is string[] => Array.isArray(part);
  readonly #router = inject(Router);
  readonly #location = inject(Location);
  /** False when the person arrived straight here, with nothing to go back to. */
  readonly #cameFromTheApp = this.#router.navigated;

  protected back(): void {
    if (this.#cameFromTheApp) this.#location.back();
    else void this.#router.navigate(['/']);
  }
}

@Component({
  selector: 'app-terms',
  imports: [LegalPage, RouterLink],
  template: `<app-legal-text [text]="text">
    <a class="btn" routerLink="/privacy" replaceUrl>Leer la política de privacidad</a>
  </app-legal-text>`,
})
export class Terms {
  protected readonly text = TERMS;
}

@Component({
  selector: 'app-privacy',
  imports: [LegalPage, RouterLink],
  template: `<app-legal-text [text]="text">
    <a class="btn" routerLink="/terms" replaceUrl>Leer los términos de uso</a>
  </app-legal-text>`,
})
export class Privacy {
  protected readonly text = PRIVACY;
}
