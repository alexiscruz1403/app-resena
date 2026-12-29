import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AppState } from '../../core/app-state';
import { Session } from '../../core/session';
import { LegalLinks } from '../legal/legal-links';

@Component({
  selector: 'app-home',
  imports: [LegalLinks, RouterLink],
  templateUrl: './home.html',
})
export class Home {
  protected readonly appState = inject(AppState);
  protected readonly session = inject(Session);
  protected readonly health = this.appState.health;

  protected readonly message = computed(() => {
    if (this.health.isLoading()) return 'Comprobando el servicio…';
    // A 503 or a lost connection. value() throws in that state, so this goes first.
    if (this.health.error()) return 'El servicio no responde. Probá de nuevo en un rato.';
    return this.health.hasValue() && this.health.value().status === 'degraded'
      ? 'El servicio funciona, más lento que lo habitual.'
      : 'El servicio funciona.';
  });
}
