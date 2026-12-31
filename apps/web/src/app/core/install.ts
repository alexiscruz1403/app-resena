import { computed, inject, Injectable, signal } from '@angular/core';
import { Toasts } from '../shared/toasts';
import { localSetting } from './local-setting';

export type Device = 'iphone' | 'android' | 'computer';

/** Only Chrome and the ones made with it have it. */
interface InstallPrompt extends Event {
  prompt(): Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
/** Only Chrome has it. The manifest names itself, so it finds this app. */
type RelatedApps = Navigator & { getInstalledRelatedApps?: () => Promise<unknown[]> };

const CHECK_MS = 2_000;
const MAX_CHECKS = 90;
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
  readonly #accepted = signal(false);
  /** The person said yes, and nothing tells yet that it is in the device. */
  readonly installing = computed(() => this.#accepted() && !this.installed());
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
      if (this.installed()) return;
      this.#accepted.set(true);
      // Android says it when the download starts, and it tells the person when it ends.
      if (this.device === 'android') return void this.#wait();
      this.#finish();
      this.#toasts.show('App instalada');
    });
    // The page could be loaded again in the middle of the download.
    if (this.device === 'android' && !this.installed()) {
      void this.#inDevice().then((found) => found && this.#finish());
    }
  }

  #finish(): void {
    done.set('1');
    this.#done.set(true);
  }

  async #inDevice(): Promise<boolean> {
    try {
      return !!(await (navigator as RelatedApps).getInstalledRelatedApps?.())?.length;
    } catch {
      return false;
    }
  }

  #waiting = false;
  async #wait(): Promise<void> {
    if (this.#waiting) return;
    this.#waiting = true;
    if ('getInstalledRelatedApps' in navigator) {
      for (let checks = 0; checks < MAX_CHECKS; checks++) {
        if (await this.#inDevice()) return this.#finish();
        await new Promise((resolve) => setTimeout(resolve, CHECK_MS));
      }
    }
    // Nothing says that it ended, so this visit does not either. The next one takes it as done,
    // unless the browser offers it again.
    done.set('1');
  }

  async install(): Promise<void> {
    // The browser lets use each one only once.
    const prompt = this.#prompt();
    this.#prompt.set(null);
    const answer = await prompt?.prompt();
    if (answer?.outcome === 'accepted') this.#accepted.set(true);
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
    return !this.installed() && !this.installing() && offered.get() === null;
  }
  offered(): void {
    offered.set('1');
  }
}
