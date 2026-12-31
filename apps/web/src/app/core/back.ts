import { Location } from '@angular/common';
import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';

/** The button to go back, which never leaves the app. */
@Injectable({ providedIn: 'root' })
export class Back {
  readonly #router = inject(Router);
  readonly #location = inject(Location);

  /** `otherwise`: where to go when the person arrived straight to the page. */
  go(otherwise: string): void {
    // Not every browser has it. Without it, one page before this one is enough.
    const { navigation } = globalThis as { navigation?: { canGoBack: boolean } };
    const possible =
      navigation?.canGoBack ?? !!this.#router.lastSuccessfulNavigation()?.previousNavigation;
    if (possible) this.#location.back();
    else void this.#router.navigateByUrl(otherwise);
  }
}
