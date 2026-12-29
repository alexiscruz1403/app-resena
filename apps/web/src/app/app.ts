import { Component, computed, type ElementRef, inject, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map, pairwise } from 'rxjs';
import { AppState } from './core/app-state';
import { Connection } from './core/connection';
import { Install } from './core/install';
import { Notices } from './core/notices';
import { Reporting } from './core/reporting';
import { Saved } from './core/saved';
import { Session } from './core/session';
import { Sync } from './core/sync';
import { ReportDialog } from './features/reports/report-dialog';
import { Icon, type IconName } from './shared/icon';
import { ConfirmDialog } from './shared/confirm';
import { pluralize } from './shared/text';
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
  readonly #sync = inject(Sync);
  readonly #connection = inject(Connection);
  /** Always in sight: whether what the person did is in the server (OFF-4). */
  protected readonly state = computed((): { icon: IconName; text: string } => {
    const { length } = this.#sync.changes();
    if (length) {
      const icon = this.#connection.online() ? 'clock' : 'offline';
      return { icon, text: pluralize(length, 'pendiente', 'pendientes') };
    }
    const state = this.#connection.state();
    if (state === 'online') return { icon: 'online', text: 'Al día' };
    return { icon: 'offline', text: state === 'offline' ? 'Sin conexión' : 'Sin servicio' };
  });
  protected readonly catalog = this.#appState.catalog;
  protected readonly sections = computed((): Section[] => [
    { path: '/', name: 'Inicio', icon: 'home' },
    ...(this.#appState.catalog()
      ? [
          { path: '/feed', name: 'Feed', icon: 'feed' as const },
          { path: '/search', name: 'Buscar', icon: 'search' as const },
          {
            path: '/saved',
            name: 'Guardados',
            icon: 'save' as const,
            pending: this.#sync.changes().length ? 'Hay cambios pendientes' : '',
          },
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
    inject(Saved).start();
    // The browser offers to install it only once, early.
    inject(Install);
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
