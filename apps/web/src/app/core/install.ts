import { computed, inject, Injectable, signal } from '@angular/core';
import { Toasts } from '../shared/toasts';
import { localSetting } from './local-setting';

export type Device = 'iphone' | 'android' | 'computer';

/** Only Chrome and the ones made with it have it. */
interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const LATER_MS = 30 * 24 * 60 * 60 * 1000;
const later = localSetting('install-later');
const offered = localSetting('install-offered');
const done = localSetting('installed');

function deviceOf({ userAgent, maxTouchPoints }: Navigator): Device {
  // An iPad says it is a Mac, but no Mac has a touch screen.
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) {
    return 'iphone';
  }
  return /Android/.test(userAgent) ? 'android' : 'computer';
}

/** Installing the app, and when to offer it (OFF-1, OFF-6). */
@Injectable({ providedIn: 'root' })
export class Install {
  readonly #toasts = inject(Toasts);
  readonly device = deviceOf(navigator);
  /** The app was opened from its icon. */
  readonly #standalone =
    matchMedia('(display-mode: standalone)').matches ||
    (navigator as { standalone?: boolean }).standalone === true;
  /** Or it was installed from this browser, which does not tell it later. */
  readonly #done = signal(done.get() !== null);
  readonly installed = computed(() => this.#standalone || this.#done());
  readonly #prompt = signal<InstallPrompt | null>(null);
  /** The button can install it. If not, the person does it from the menu of the browser. */
  readonly ready = computed(() => this.#prompt() !== null);
  readonly #dismissed = signal(Number(later.get() ?? 0));
  readonly bannerShown = computed(
    () => !this.installed() && Date.now() - this.#dismissed() > LATER_MS,
  );

  constructor() {
    addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.#prompt.set(event as InstallPrompt);
      // The browser only offers it when it is not installed, or not any more.
      done.clear();
      this.#done.set(false);
    });
    addEventListener('appinstalled', () => {
      this.#prompt.set(null);
      done.set('1');
      this.#done.set(true);
      this.#toasts.show('App instalada');
    });
  }

  async install(): Promise<void> {
    // The browser lets use each one only once.
    const prompt = this.#prompt();
    this.#prompt.set(null);
    await prompt?.prompt();
  }

  dismissBanner(): void {
    const before = this.#dismissed();
    this.#dismiss(Date.now());
    this.#toasts.show('Podés instalarla cuando quieras desde Cuenta', () => this.#dismiss(before));
  }

  #dismiss(when: number): void {
    this.#dismissed.set(when);
    later.set(`${when}`);
  }

  /** True only once: before the first record a person saves. */
  shouldOffer(): boolean {
    return !this.installed() && offered.get() === null;
  }
  offered(): void {
    offered.set('1');
  }
}
