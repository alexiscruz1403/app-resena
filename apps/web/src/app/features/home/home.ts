import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppState } from '../../core/app-state';
import { Connection } from '../../core/connection';
import { Install } from '../../core/install';
import { Saved } from '../../core/saved';
import { Session } from '../../core/session';
import { OfflineNotice } from '../../shared/notices';
import { InstallBanner } from '../install/install-banner';
import { LegalLinks } from '../legal/legal-links';
import { Recommendations } from '../recommendations/recommendations';
import { CurrentRecord } from './current-record';
import { GroupReviews } from './group-reviews';

@Component({
  selector: 'app-home',
  imports: [
    CurrentRecord,
    GroupReviews,
    InstallBanner,
    LegalLinks,
    NgTemplateOutlet,
    OfflineNotice,
    Recommendations,
    RouterLink,
  ],
  styleUrl: '../../shared/scene.css',
  templateUrl: './home.html',
})
export class Home {
  protected readonly appState = inject(AppState);
  protected readonly session = inject(Session);
  protected readonly health = this.appState.health;

  /** Whether there is a record to go on with. Undefined until it is known. */
  protected readonly current = signal<boolean | undefined>(undefined);
  protected readonly connection = inject(Connection);
  readonly #install = inject(Install);
  readonly #saved = inject(Saved);
  /** Once the person knows what the app is for. */
  protected readonly offerInstall = computed(
    () => this.#install.bannerShown() && this.connection.online() && this.#saved.rated(),
  );

  protected readonly message = computed(() => {
    if (this.connection.state() === 'offline') return 'No hay conexión.';
    if (this.connection.state() === 'down') return 'El servicio no responde. Probá en un rato.';
    // Only after asking to try again: when all is well there is nothing to say.
    if (this.health.status() === 'reloading') return 'Comprobando el servicio…';
    // A 503 or a lost connection. value() throws in that state, so this goes first.
    if (this.health.error()) return 'El servicio no responde. Probá de nuevo en un rato.';
    return this.health.hasValue() && this.health.value().status === 'degraded'
      ? 'El servicio funciona, más lento que lo habitual.'
      : '';
  });
}
