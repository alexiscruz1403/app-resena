import { httpResource } from '@angular/common/http';
import {
  Component,
  computed,
  type ElementRef,
  inject,
  output,
  signal,
  viewChild,
} from '@angular/core';
import type { Cards, PersonCard } from '@vynlist/shared';
import { Social } from '../../core/social';
import { messageOf } from '../../shared/forms';
import { LoadError } from '../../shared/notices';
import { pluralize } from '../../shared/text';
import { Toasts } from '../../shared/toasts';
import { PersonRow } from '../people/person-row';

/** In the own profile, only while there are some (SEG-3). */
@Component({
  selector: 'app-follow-requests',
  imports: [LoadError, PersonRow],
  template: `<div #area class="outline-none" tabindex="-1">
    @if (requests.hasValue()) {
      @if (requests.value().people.length) {
        <section class="grid max-w-[46rem] gap-2">
          <h2 class="title-2">{{ title() }}</h2>
          <p class="text-[0.875rem] text-ink-2">
            Si aceptás, van a ver tu perfil completo y tus reseñas.
          </p>
          <ul class="border-t border-line">
            @for (person of requests.value().people; track person.username) {
              <li class="border-b border-line">
                <app-person-row [person]="person">
                  <button
                    type="button"
                    class="btn btn-primary"
                    [disabled]="busy()"
                    [attr.aria-label]="'Aceptar a ' + person.name"
                    (click)="answer(person, true)"
                  >
                    Aceptar
                  </button>
                  <button
                    type="button"
                    class="btn"
                    [disabled]="busy()"
                    [attr.aria-label]="'Rechazar a ' + person.name"
                    (click)="answer(person, false)"
                  >
                    Rechazar
                  </button>
                </app-person-row>
              </li>
            }
          </ul>
        </section>
      }
    } @else if (requests.error()) {
      <app-load-error heading="No pudimos cargar las solicitudes" (retry)="requests.reload()" />
    }
  </div>`,
})
export class FollowRequests {
  readonly answered = output();
  protected readonly requests = httpResource<Cards>(() => '/api/follow-requests');
  protected readonly busy = signal(false);
  protected readonly title = computed(
    () =>
      `${pluralize(this.requests.value()!.people.length, 'solicitud', 'solicitudes')} de seguimiento`,
  );
  private readonly area = viewChild.required<ElementRef<HTMLElement>>('area');
  readonly #social = inject(Social);
  readonly #toasts = inject(Toasts);

  protected async answer({ username, name }: PersonCard, accept: boolean): Promise<void> {
    this.busy.set(true);
    try {
      await (accept ? this.#social.accept(username) : this.#social.reject(username));
      this.#toasts.show(
        accept ? `${name} ya puede ver tu perfil` : `Rechazaste la solicitud de ${name}`,
      );
      this.answered.emit();
      this.area().nativeElement.focus({ preventScroll: true });
    } catch (error) {
      this.#toasts.show(messageOf(error));
    } finally {
      // It may also be that the other person cancelled it.
      this.requests.reload();
      this.busy.set(false);
    }
  }
}
