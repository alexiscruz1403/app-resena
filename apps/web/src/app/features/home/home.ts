import { httpResource } from '@angular/common/http';
import { Component, computed } from '@angular/core';
import type { Salud } from '@vynlist/shared';

@Component({
  selector: 'app-home',
  templateUrl: './home.html',
})
export class Home {
  protected readonly salud = httpResource<Salud>(() => '/api/salud');

  protected readonly mensaje = computed(() => {
    if (this.salud.isLoading()) return 'Comprobando el servicio…';
    // A 503 or a lost connection. value() throws in that state, so this goes first.
    if (this.salud.error()) return 'El servicio no responde. Probá de nuevo en un rato.';
    return this.salud.value()?.estado === 'degradado'
      ? 'El servicio funciona, más lento que lo habitual.'
      : 'El servicio funciona.';
  });
}
