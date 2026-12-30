import { httpResource } from '@angular/common/http';
import { Component, computed } from '@angular/core';
import type { Platform, PlatformService } from '@vynlist/shared';
import { Icon } from '../../shared/icon';
import { LoadError } from '../../shared/notices';
import { SkeletonRows } from '../../shared/skeleton';
import { formatRecent, pluralize } from '../../shared/text';

type Service = Platform['services'][number];

const NAMES: Record<PlatformService, string> = {
  database: 'Base de datos',
  cache: 'Redis',
  worker: 'Worker',
  spotify: 'Spotify',
  musicbrainz: 'MusicBrainz',
  listenbrainz: 'ListenBrainz',
  coverart: 'Cover Art Archive',
  resend: 'Resend',
  backup: 'Último respaldo',
};
const STATES = { ok: 'Funciona', failing: 'Con problemas', unknown: 'Sin datos' };

/** Of the providers it shows the last real use: nothing is asked only for this page (ADM-8). */
@Component({
  selector: 'app-services',
  imports: [Icon, LoadError, SkeletonRows],
  template: `<section class="glass box grid gap-3.5" aria-labelledby="services-heading">
    <h2 class="title-2" id="services-heading">Servicios</h2>
    @if (platform.hasValue()) {
      <ul>
        @for (service of services(); track service.name) {
          <li
            class="grid min-h-14 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-t border-line px-2 py-1.5 first:border-0"
            [class]="service.state === 'failing' ? 'rounded-base bg-warning text-on-warning' : ''"
          >
            <app-icon [class.text-success]="service.state === 'ok'" [name]="service.icon" />
            <span class="min-w-0">
              <b class="block font-semibold">{{ service.name }}</b>
              <small
                class="block text-[0.875rem]"
                [class.text-ink-2]="service.state !== 'failing'"
                >{{ service.detail }}</small
              >
            </span>
            <span class="text-right">{{ service.word }}</span>
          </li>
        }
      </ul>
    } @else if (platform.isLoading()) {
      <app-skeleton-rows [count]="5" />
    } @else {
      <app-load-error heading="No pudimos ver el estado" (retry)="platform.reload()" />
    }
  </section>`,
})
export class ServicesState {
  protected readonly platform = httpResource<Platform>(() => '/api/admin/platform');
  protected readonly services = computed(() => {
    if (!this.platform.hasValue()) return [];
    const { services, failedJobs } = this.platform.value();
    return services.map((service) => ({
      name: NAMES[service.service],
      state: service.state,
      word:
        service.service === 'backup'
          ? { ok: 'Al día', failing: 'Atrasado', unknown: 'Sin datos' }[service.state]
          : STATES[service.state],
      icon: ({ ok: 'done', failing: 'warning', unknown: 'minus' } as const)[service.state],
      detail: describe(service, failedJobs),
    }));
  });
}

function describe({ service, state, at, status }: Service, failedJobs: number): string {
  const when = at && formatRecent(at);
  switch (service) {
    case 'database':
      return 'Guarda las cuentas, las reseñas y el catálogo propio.';
    case 'cache':
      return state === 'ok'
        ? 'Guarda por un tiempo lo que viene de afuera.'
        : 'No responde. La app sigue, más lenta.';
    case 'worker': {
      const failed = failedJobs
        ? ` ${pluralize(failedJobs, 'tarea falló', 'tareas fallaron')} en el último día.`
        : '';
      return (when ? `Última señal: ${when}.` : 'Nunca dio señales.') + failed;
    }
    case 'backup':
      return when ? `Terminó ${when}.` : 'Todavía no se registró ninguno.';
    default:
      if (!when) return 'Nadie lo usó en los últimos siete días.';
      if (state === 'ok') return `Respondió ${when}.`;
      return status ? `Respondió con el error ${status}, ${when}.` : `No respondió, ${when}.`;
  }
}
