import { httpResource } from '@angular/common/http';
import { Component, type ElementRef, inject, signal, viewChild } from '@angular/core';
import type { Cards, PersonCard } from '@vynlist/shared';
import { Social } from '../../core/social';
import { messageOf } from '../../shared/forms';
import { LoadError } from '../../shared/notices';
import { SkeletonRows } from '../../shared/skeleton';
import { Toasts } from '../../shared/toasts';
import { PersonRow } from '../people/person-row';

@Component({
  selector: 'app-blocked-people',
  imports: [LoadError, PersonRow, SkeletonRows],
  template: `<section class="panel">
    <h2 #heading class="title-2 outline-none" tabindex="-1">Usuarios bloqueados</h2>
    @if (blocks.hasValue()) {
      <ul class="w-full empty:hidden">
        @for (person of blocks.value().people; track person.username) {
          <li class="border-t border-line first:border-0">
            <app-person-row [person]="person">
              <button
                type="button"
                class="btn"
                [disabled]="busy()"
                [attr.aria-label]="'Desbloquear a ' + person.name"
                (click)="unblock(person)"
              >
                Desbloquear
              </button>
            </app-person-row>
          </li>
        }
      </ul>
      @if (!blocks.value().people.length) {
        <p>No bloqueaste a nadie. Podés hacerlo desde el perfil de cada persona.</p>
      }
    } @else if (blocks.isLoading()) {
      <app-skeleton-rows class="w-full" [count]="1" [coverSize]="2.75" />
    } @else {
      <app-load-error heading="No pudimos cargar la lista" (retry)="blocks.reload()" />
    }
  </section>`,
})
export class BlockedPeople {
  protected readonly blocks = httpResource<Cards>(() => '/api/blocks');
  protected readonly busy = signal(false);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');
  readonly #social = inject(Social);
  readonly #toasts = inject(Toasts);

  protected async unblock({ username, name }: PersonCard): Promise<void> {
    this.busy.set(true);
    try {
      await this.#social.unblock(username);
      this.#toasts.show(`Desbloqueaste a ${name}`);
      this.blocks.reload();
      this.heading().nativeElement.focus();
    } catch (error) {
      this.#toasts.show(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }
}
