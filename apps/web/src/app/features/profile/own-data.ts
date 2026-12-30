import { HttpClient } from '@angular/common/http';
import { Component, inject, input, signal, viewChild } from '@angular/core';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import { Router } from '@angular/router';
import type { Me } from '@vinlist/shared';
import { firstValueFrom } from 'rxjs';
import { Session } from '../../core/session';
import { Sync } from '../../core/sync';
import { Dialog } from '../../shared/dialog';
import { Field, FormError } from '../../shared/field';
import { filled, messageOf, send } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { Toasts } from '../../shared/toasts';

/** A copy of everything, and leaving for good (PER-7). */
@Component({
  selector: 'app-own-data',
  imports: [Dialog, Field, FormError, FormField, FormRoot, Icon],
  template: `<section class="panel">
      <h2 class="title-2">Tus datos</h2>
      <p>
        Descargá una copia de todo lo que guardamos sobre vos: tu cuenta, tus reseñas, tus
        comentarios y a quién seguís. Es un archivo de texto en formato JSON.
      </p>
      <button type="button" class="btn" [disabled]="downloading()" (click)="download()">
        <app-icon name="download" [size]="18" />Descargar mis datos
      </button>
      @if (user().role === 'admin') {
        <p class="text-[0.875rem] text-ink-2">
          La cuenta de administración no se elimina desde la app: sin ella, nadie podría invitar ni
          revisar denuncias. Se elimina desde el servidor.
        </p>
      } @else {
        <p>También podés eliminar tu cuenta, con todo lo que publicaste.</p>
        <button type="button" class="btn" (click)="ask()">
          <app-icon name="trash" [size]="18" />Eliminar mi cuenta
        </button>
      }
    </section>

    <app-dialog #dialog heading="¿Eliminar tu cuenta?" (closed)="clear()">
      <form class="grid gap-4" [formRoot]="form" (submit)="remove()">
        <p>Se borran tu perfil, tus reseñas y tus comentarios. No se puede deshacer.</p>
        <p class="text-[0.875rem] text-ink-2">
          Si querés conservar una copia, descargá tus datos antes. En los respaldos, todo desaparece
          a los 30 días.
        </p>
        <!-- For the password manager to know which account it is. -->
        <input
          class="sr-only"
          type="text"
          autocomplete="username"
          tabindex="-1"
          aria-hidden="true"
          readonly
          [value]="user().email"
        />
        <app-field
          label="Tu contraseña"
          type="password"
          autocomplete="current-password"
          [formField]="form.password"
        />
        <app-form-error [form]="form" />
        <div class="flex flex-wrap gap-2.5">
          <button type="button" class="btn" (click)="dialog.close()">Conservar la cuenta</button>
          <button class="btn btn-danger" [disabled]="form().submitting()">
            Eliminar mi cuenta
          </button>
        </div>
      </form>
    </app-dialog>`,
})
export class OwnData {
  readonly user = input.required<Me>();
  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  readonly #session = inject(Session);
  readonly #sync = inject(Sync);
  readonly #toasts = inject(Toasts);
  protected readonly downloading = signal(false);
  protected readonly form = form(signal({ password: '' }), (path) => {
    filled(path.password, 'Escribí tu contraseña.');
  });
  private readonly dialog = viewChild.required<Dialog>('dialog');

  /** Through the page and not as a link, so a failure is explained here. */
  protected async download(): Promise<void> {
    this.downloading.set(true);
    try {
      const data = await firstValueFrom(this.#http.get<object>('/api/me/data'));
      const file = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = `vinlist-${this.user().username}.json`;
      link.click();
      // The browser needs it for a moment more.
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      this.#toasts.show('Descargaste tus datos');
    } catch (error) {
      this.#toasts.show(messageOf(error));
    } finally {
      this.downloading.set(false);
    }
  }

  protected ask(): void {
    this.clear();
    this.dialog().open();
  }

  /** The password does not stay in a closed dialog. */
  protected clear(): void {
    this.form().reset({ password: '' });
  }

  protected async remove(): Promise<void> {
    const done = await send(this.form, () =>
      firstValueFrom(this.#http.delete('/api/me', { body: this.form().value() })),
    );
    if (!done) return;
    this.dialog().close();
    // Nothing of this person stays in the device either.
    await this.#sync.forget();
    this.#session.set(null);
    await this.#router.navigate(['/login']);
    this.#toasts.show('Eliminamos tu cuenta y todo lo que tenía');
  }
}
