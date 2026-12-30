import { HttpClient } from '@angular/common/http';
import { Component, inject, output, signal } from '@angular/core';
import type { EmptiedCache } from '@vynlist/shared';
import { firstValueFrom } from 'rxjs';
import { Confirm } from '../../shared/confirm';
import { messageOf } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { Toasts } from '../../shared/toasts';

/** Deletes what Redis keeps of Spotify for a while (ADM-10). */
@Component({
  selector: 'app-spotify-cache',
  imports: [Icon],
  template: `<section class="grid justify-items-start gap-3.5">
    <h2 class="title-2">Contenido de Spotify</h2>
    <p class="max-w-[65ch]">
      Borra las búsquedas, los detalles y las portadas guardadas por un tiempo. Las reseñas no
      cambian y el catálogo se vuelve a cargar con el uso.
    </p>
    <button type="button" class="btn" [disabled]="busy()" (click)="empty()">
      <app-icon name="trash" [size]="18" />Vaciar la caché
    </button>
  </section>`,
})
export class SpotifyCache {
  readonly cleared = output();
  readonly #http = inject(HttpClient);
  readonly #confirm = inject(Confirm);
  readonly #toasts = inject(Toasts);
  protected readonly busy = signal(false);

  protected async empty(): Promise<void> {
    const sure = await this.#confirm.ask({
      heading: '¿Vaciar la caché de Spotify?',
      text: ['La búsqueda y los detalles van a tardar más hasta que se vuelvan a cargar.'],
      action: 'Vaciar la caché',
      danger: true,
    });
    if (!sure) return;
    this.busy.set(true);
    try {
      await firstValueFrom(this.#http.delete<EmptiedCache>('/api/admin/platform/spotify-cache'));
      this.#toasts.show('Caché vaciada');
      this.cleared.emit();
    } catch (error) {
      this.#toasts.show(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }
}
