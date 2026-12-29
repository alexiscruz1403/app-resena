import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Install } from '../../core/install';
import { Icon } from '../../shared/icon';

/** In the home page. The page decides if it is the moment. */
@Component({
  selector: 'app-install-banner',
  imports: [Icon, RouterLink],
  template: `<section
    class="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-base bg-surface-2 px-4.5 py-4"
    aria-labelledby="install-banner"
  >
    <app-icon class="self-start text-primary-text" name="download" [size]="24" />
    <div class="flex-[1_1_13rem]">
      <h2 id="install-banner" class="text-[1.125rem] font-bold">Instalá la app</h2>
      <p>Se abre desde su ícono y conserva tus discos descargados.</p>
    </div>
    <div class="flex flex-wrap gap-2">
      @if (install.ready()) {
        <button type="button" class="btn btn-primary" (click)="install.install()">Instalar</button>
      } @else {
        <a class="btn btn-primary" routerLink="/install">Ver cómo</a>
      }
      <button
        type="button"
        class="btn bg-transparent text-primary-text"
        (click)="install.dismissBanner()"
      >
        Ahora no
      </button>
    </div>
  </section>`,
})
export class InstallBanner {
  protected readonly install = inject(Install);
}
