import { httpResource } from '@angular/common/http';
import { Component } from '@angular/core';
import type { AdminActions } from '@vinlist/shared';
import { LoadError } from '../../shared/notices';
import { SkeletonRows } from '../../shared/skeleton';
import { formatDateTime } from '../../shared/text';

type Action = AdminActions['actions'][number];
const THING = { review: 'una reseña', comment: 'un comentario', profile: 'el perfil' };

/** What the administration did, the last ones first (ADM-11). */
@Component({
  selector: 'app-last-actions',
  imports: [LoadError, SkeletonRows],
  template: `<section class="panel">
    <h2 class="title-2">Últimas acciones</h2>
    @if (actions.hasValue()) {
      <ul class="w-full">
        @for (action of actions.value().actions; track action.id) {
          <li class="border-t border-line py-2.5 first:border-0">
            <span class="block wrap-anywhere">{{ describe(action) }}</span>
            <small class="block text-[0.875rem] text-ink-2">{{ date(action.createdAt) }}</small>
          </li>
        } @empty {
          <li>Todavía no hay acciones registradas.</li>
        }
      </ul>
    } @else if (actions.isLoading()) {
      <app-skeleton-rows class="w-full" [count]="2" />
    } @else {
      <app-load-error heading="No pudimos cargar las acciones" (retry)="actions.reload()" />
    }
  </section>`,
})
export class LastActions {
  protected readonly actions = httpResource<AdminActions>(() => '/api/admin/platform/actions');
  protected readonly date = formatDateTime;

  reload(): void {
    this.actions.reload();
  }

  protected describe({ action, content, username, title }: Action): string {
    const whose = username ? `de @${username}` : 'de una cuenta borrada';
    const about = `${content ? THING[content] : 'contenido'} ${whose}`;
    const named = title ? ` “${title}”` : '';
    switch (action) {
      case 'registration_opened':
        return 'Abriste el registro';
      case 'registration_closed':
        return 'Cerraste el registro';
      case 'invitation_created':
        return 'Creaste una invitación';
      case 'invitation_revoked':
        return 'Anulaste una invitación';
      case 'release_created':
        return `Agregaste un disco${named}`;
      case 'release_edited':
        return `Corregiste un disco${named}`;
      case 'recordings_merged':
        return `Uniste dos canciones${named}`;
      case 'recordings_distinct':
        return `Marcaste como distintas dos canciones${named}`;
      case 'cache_emptied':
        return 'Vaciaste la caché de Spotify';
      case 'content_hidden':
        return `Ocultaste ${about}`;
      case 'report_dismissed':
        return `Desestimaste una denuncia sobre ${about}`;
      case 'content_restored':
        return `Volviste a mostrar ${about}`;
    }
  }
}
