import { Component, computed, type ElementRef, inject, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map, pairwise } from 'rxjs';
import { AppState } from './core/app-state';
import { Notices } from './core/notices';
import { Reporting } from './core/reporting';
import { Session } from './core/session';
import { ReportDialog } from './features/reports/report-dialog';
import { Icon, type IconName } from './shared/icon';
import { ConfirmDialog } from './shared/confirm';
import { ToastRegion } from './shared/toasts';

interface Section {
  path: string;
  name: string;
  icon: IconName;
  pending?: string;
}

@Component({
  selector: 'app-root',
  imports: [
    ConfirmDialog,
    Icon,
    ReportDialog,
    RouterLink,
    RouterLinkActive,
    RouterOutlet,
    ToastRegion,
  ],
  templateUrl: './app.html',
})
export class App {
  readonly #appState = inject(AppState);
  readonly #me = inject(Session).me;
  /** Without a session there is nowhere to go. */
  protected readonly framed = computed(() => !!this.#me()?.termsAccepted);
  protected readonly reporting = inject(Reporting);
  readonly #notices = inject(Notices).current;
  /** For the dot, which also needs words. */
  readonly #pending = computed(() => {
    const { requests, hidden, reports } = this.#notices();
    return [
      requests && 'Hay solicitudes de seguimiento',
      hidden && 'Hay contenido oculto',
      reports && 'Hay denuncias abiertas',
    ]
      .filter(Boolean)
      .join('. ');
  });
  protected readonly sections = computed((): Section[] => [
    { path: '/', name: 'Inicio', icon: 'home' },
    ...(this.#appState.catalog()
      ? [
          { path: '/feed', name: 'Feed', icon: 'feed' as const },
          { path: '/search', name: 'Buscar', icon: 'search' as const },
        ]
      : []),
    {
      path: `/profile/${this.#me()?.username}`,
      name: 'Perfil',
      icon: 'profile',
      pending: this.#pending(),
    },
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
