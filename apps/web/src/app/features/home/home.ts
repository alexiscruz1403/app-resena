import { Component, computed, inject } from '@angular/core';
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

@Component({
  selector: 'app-home',
  imports: [InstallBanner, LegalLinks, OfflineNotice, Recommendations, RouterLink],
  templateUrl: './home.html',
})
export class Home {
  protected readonly appState = inject(AppState);
  protected readonly session = inject(Session);
  protected readonly health = this.appState.health;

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
    if (this.health.isLoading()) return 'Comprobando el servicio…';
    // A 503 or a lost connection. value() throws in that state, so this goes first.
    if (this.health.error()) return 'El servicio no responde. Probá de nuevo en un rato.';
    return this.health.hasValue() && this.health.value().status === 'degraded'
      ? 'El servicio funciona, más lento que lo habitual.'
      : 'El servicio funciona.';
  });
}
