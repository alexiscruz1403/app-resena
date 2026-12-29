import { DatePipe } from '@angular/common';
import { HttpClient, httpResource } from '@angular/common/http';
import { Component, type ElementRef, inject, signal, viewChild } from '@angular/core';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import {
  type CreatedInvitation,
  type Invitation,
  NOTE_MAX,
  type Registration,
} from '@vynlist/shared';
import { firstValueFrom } from 'rxjs';
import { Dialog } from '../../shared/dialog';
import { Field, FormError } from '../../shared/field';
import { messageOf, send } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { LoadError } from '../../shared/notices';
import { SkeletonRows } from '../../shared/skeleton';
import { pluralize } from '../../shared/text';
import { Toasts } from '../../shared/toasts';
import { AdminNav } from './admin-nav';

/** Open or close the registration, and the invitations (ADM-12). */
@Component({
  selector: 'app-platform',
  imports: [
    AdminNav,
    DatePipe,
    Dialog,
    Field,
    FormError,
    FormField,
    FormRoot,
    Icon,
    LoadError,
    SkeletonRows,
  ],
  template: `<div class="page">
      <h1 #heading class="title-1 outline-none" tabindex="-1">Registro e invitaciones</h1>
      <app-admin-nav />
      @if (registration.hasValue()) {
        @let r = registration.value();
        <section class="panel">
          <h2 class="title-2">Registro</h2>
          <p>
            <b class="font-semibold">{{ places(r) }}</b>
            {{
              r.free > 0
                ? pluralize(r.free, 'lugar libre', 'lugares libres') + '.'
                : 'No quedan lugares. Se libera uno al borrar una cuenta o anular una invitación.'
            }}
          </p>
          <label class="flex min-h-11 cursor-pointer items-center gap-3.5">
            <input
              #toggle
              type="checkbox"
              role="switch"
              class="switch"
              aria-describedby="open-hint"
              [checked]="r.open"
              [disabled]="busy()"
              (change)="setOpen(toggle)"
            />
            <span>
              <b class="block font-semibold">Registro abierto</b>
              <small class="block text-[0.875rem] text-ink-2" id="open-hint"
                >Cualquiera puede crear una cuenta sin invitación. El tope de {{ r.maxGuests }}
                {{ r.maxGuests === 1 ? 'invitado' : 'invitados' }} se mantiene.</small
              >
            </span>
          </label>
          <button
            type="button"
            class="btn btn-primary"
            [disabled]="r.free < 1"
            (click)="newDialog.open()"
          >
            <app-icon name="plus" [size]="18" />Crear invitación
          </button>
        </section>
        <section class="panel">
          <h2 class="title-2">Invitaciones sin usar</h2>
          <ul class="w-full empty:hidden">
            @for (invitation of r.invitations; track invitation.id) {
              <li
                class="flex items-center justify-between gap-3 border-t border-line py-2.5 first:border-0"
              >
                <span class="min-w-0">
                  <b class="block font-semibold wrap-anywhere">{{
                    invitation.note || 'Sin nota'
                  }}</b>
                  <small class="block text-[0.875rem] text-ink-2">
                    {{ invitation.expired ? 'Venció el' : 'Vence el' }}
                    {{ invitation.expiresAt | date: 'd/M/yyyy, H:mm' }}
                    @if (invitation.expired) {
                      . Ya no ocupa un lugar
                    }
                  </small>
                </span>
                <button
                  type="button"
                  class="btn"
                  [attr.aria-label]="
                    (invitation.expired ? 'Quitar' : 'Anular') +
                    ' la invitación ' +
                    (invitation.note || 'sin nota')
                  "
                  (click)="invitation.expired ? remove(invitation) : askToRevoke(invitation)"
                >
                  {{ invitation.expired ? 'Quitar' : 'Anular' }}
                </button>
              </li>
            }
          </ul>
          @if (!r.invitations.length) {
            <p>No hay invitaciones sin usar.</p>
          }
        </section>
      } @else if (registration.isLoading()) {
        <app-skeleton-rows [count]="3" />
      } @else {
        <app-load-error heading="No pudimos cargar el registro" (retry)="registration.reload()" />
      }
    </div>

    <app-dialog #newDialog heading="Crear invitación">
      <form class="grid justify-items-start gap-4" [formRoot]="form" (submit)="create()">
        <p>El enlace sirve para una sola cuenta y vence a los 7 días.</p>
        <app-field
          label="Nota"
          hint="Para acordarte de quién es. La ves solo vos."
          [optional]="true"
          [limit]="noteMax"
          [formField]="form.note"
        />
        <app-form-error class="w-full" [form]="form" />
        <div class="flex flex-wrap gap-2.5">
          <button type="button" class="btn" (click)="newDialog.close()">Cancelar</button>
          <button class="btn btn-primary" [disabled]="form().submitting()">Crear invitación</button>
        </div>
      </form>
    </app-dialog>

    <app-dialog #linkDialog heading="Invitación creada">
      <p>
        Copiá el enlace y mandáselo a la persona. Se muestra solo esta vez: si se pierde, anulá la
        invitación y creá otra.
      </p>
      <div class="grid gap-1.5">
        <label class="font-semibold" for="invitation-link">Enlace</label>
        <input
          #link
          id="invitation-link"
          class="input"
          readonly
          [value]="url()"
          (focus)="link.select()"
        />
      </div>
      <div class="flex flex-wrap gap-2.5">
        <button type="button" class="btn btn-primary" (click)="copy(link)">
          {{ copied() ? 'Copiado' : 'Copiar enlace' }}
        </button>
        <button type="button" class="btn" (click)="linkDialog.close()">Listo</button>
      </div>
      <p class="sr-only" role="status">{{ copied() ? 'Enlace copiado' : '' }}</p>
    </app-dialog>

    <app-dialog #revokeDialog heading="¿Anular la invitación?">
      <p>
        El enlace{{ revoking()?.note ? ' de “' + revoking()!.note + '”' : '' }} deja de funcionar y
        se libera el lugar.
      </p>
      <div class="flex flex-wrap gap-2.5">
        <button type="button" class="btn" (click)="revokeDialog.close()">Cancelar</button>
        <button type="button" class="btn btn-danger" [disabled]="busy()" (click)="revoke()">
          Anular invitación
        </button>
      </div>
    </app-dialog>`,
})
export class Platform {
  readonly #http = inject(HttpClient);
  readonly #toasts = inject(Toasts);
  protected readonly registration = httpResource<Registration>(
    () => '/api/admin/platform/registration',
  );
  protected readonly pluralize = pluralize;
  protected readonly noteMax = NOTE_MAX;
  protected readonly busy = signal(false);
  protected readonly url = signal('');
  protected readonly copied = signal(false);
  protected readonly revoking = signal<Invitation | null>(null);
  protected readonly form = form(signal({ note: '' }));

  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');
  private readonly newDialog = viewChild.required<Dialog>('newDialog');
  private readonly linkDialog = viewChild.required<Dialog>('linkDialog');
  private readonly revokeDialog = viewChild.required<Dialog>('revokeDialog');

  protected places({ guests, maxGuests, invitations }: Registration): string {
    const valid = invitations.filter((invitation) => !invitation.expired).length;
    const more = valid
      ? ` y ${pluralize(valid, 'invitación vigente', 'invitaciones vigentes')}`
      : '';
    return `${guests} de ${pluralize(maxGuests, 'invitado', 'invitados')}${more}.`;
  }

  protected async setOpen(toggle: HTMLInputElement): Promise<void> {
    const open = toggle.checked;
    const done = await this.#do(async () => {
      this.registration.set(
        await firstValueFrom(
          this.#http.put<Registration>('/api/admin/platform/registration', { open }),
        ),
      );
      this.#toasts.show(open ? 'Registro abierto' : 'Registro cerrado');
    });
    if (!done) toggle.checked = !open;
  }

  protected async create(): Promise<void> {
    const done = await send(this.form, async () => {
      const { url } = await firstValueFrom(
        this.#http.post<CreatedInvitation>('/api/admin/platform/invitations', this.form().value()),
      );
      this.url.set(url);
    });
    if (!done) return;
    this.form().reset({ note: '' });
    this.copied.set(false);
    this.newDialog().close();
    this.linkDialog().open();
    this.registration.reload();
  }

  protected async copy(link: HTMLInputElement): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.url());
      this.copied.set(true);
    } catch {
      // Without permission, it stays selected to copy it by hand.
      link.focus();
    }
  }

  protected askToRevoke(invitation: Invitation): void {
    this.revoking.set(invitation);
    this.revokeDialog().open();
  }

  protected async revoke(): Promise<void> {
    const invitation = this.revoking();
    if (invitation) await this.remove(invitation);
    this.revokeDialog().close();
    this.heading().nativeElement.focus();
  }

  protected async remove({ id, expired }: Invitation): Promise<void> {
    await this.#do(async () => {
      await firstValueFrom(this.#http.delete(`/api/admin/platform/invitations/${id}`));
      this.registration.reload();
      this.#toasts.show(expired ? 'Invitación quitada de la lista' : 'Invitación anulada');
      this.heading().nativeElement.focus();
    });
  }

  async #do(action: () => Promise<void>): Promise<boolean> {
    this.busy.set(true);
    try {
      await action();
      return true;
    } catch (error) {
      this.#toasts.show(messageOf(error));
      return false;
    } finally {
      this.busy.set(false);
    }
  }
}
