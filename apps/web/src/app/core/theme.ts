import { computed, DOCUMENT, effect, inject, Injectable, signal } from '@angular/core';
import { mediaQuery } from '../shared/media';
import { localSetting } from './local-setting';

const setting = localSetting('theme');

/** The one of the system, until the person chooses. `public/theme.js` sets it before the app opens. */
@Injectable({ providedIn: 'root' })
export class Theme {
  readonly #system = mediaQuery('(prefers-color-scheme: dark)');
  readonly #chosen = signal(setting.get());
  readonly dark = computed(() => {
    const chosen = this.#chosen();
    return chosen ? chosen === 'dark' : this.#system();
  });

  constructor() {
    const document = inject(DOCUMENT);
    effect(() => {
      const dark = this.dark();
      document.documentElement.dataset['theme'] = dark ? 'dark' : 'light';
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', dark ? '#3f0857' : '#cc99eb');
    });
  }

  toggle(): void {
    const next = this.dark() ? 'light' : 'dark';
    setting.set(next);
    this.#chosen.set(next);
  }
}
