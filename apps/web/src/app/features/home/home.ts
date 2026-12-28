import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Estado } from '../../core/estado';

@Component({
  selector: 'app-home',
  imports: [RouterLink],
  templateUrl: './home.html',
})
export class Home {
  protected readonly estado = inject(Estado);
  protected readonly salud = this.estado.salud;

  protected readonly mensaje = computed(() => {
    if (this.salud.isLoading()) return 'Comprobando el servicio…';
    // A 503 or a lost connection. value() throws in that state, so this goes first.
    if (this.salud.error()) return 'El servicio no responde. Probá de nuevo en un rato.';
    return this.salud.hasValue() && this.salud.value().estado === 'degradado'
      ? 'El servicio funciona, más lento que lo habitual.'
      : 'El servicio funciona.';
  });
}
