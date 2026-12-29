import { Component, computed, type ElementRef, inject, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map, pairwise } from 'rxjs';
import { AppState } from './core/app-state';
import { Session } from './core/session';
import { Icon, type IconName } from './shared/icon';
import { ToastRegion } from './shared/toasts';

@Component({
  selector: 'app-root',
  imports: [Icon, RouterLink, RouterLinkActive, RouterOutlet, ToastRegion],
  templateUrl: './app.html',
})
export class App {
  readonly #appState = inject(AppState);
  readonly #me = inject(Session).me;
  /** Without a session there is nowhere to go. */
  protected readonly framed = computed(() => !!this.#me()?.termsAccepted);
  protected readonly sections = computed((): { path: string; name: string; icon: IconName }[] => [
    { path: '/', name: 'Inicio', icon: 'home' },
    ...(this.#appState.catalog()
      ? [{ path: '/search', name: 'Buscar', icon: 'search' as const }]
      : []),
    { path: `/profile/${this.#me()?.username}`, name: 'Perfil', icon: 'profile' },
  ]);
  private readonly content = viewChild.required<ElementRef<HTMLElement>>('content');

  constructor() {
    // A screen reader starts reading the new page, not the link that was pressed.
    inject(Router)
      .events.pipe(
        filter((event) => event instanceof NavigationEnd),
        map((event) => event.urlAfterRedirects.split('?')[0]),
        pairwise(),
        filter(([before, now]) => before !== now),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.content().nativeElement.focus({ preventScroll: true }));
  }
}
