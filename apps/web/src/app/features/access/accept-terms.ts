import { HttpClient } from '@angular/common/http';
import { Component, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { type Me, TERMS_VERSION } from '@vynlist/shared';
import { firstValueFrom } from 'rxjs';
import { Session } from '../../core/session';
import { messageOf } from '../../shared/forms';
import { CONTACT_EMAIL } from '../../shared/contact';
import { LegalLinks } from '../legal/legal-links';

/** The texts changed since the last time (LEG-7). */
@Component({
  selector: 'app-accept-terms',
  imports: [LegalLinks],
  template: `<div class="access">
    <h1 class="title-1">Cambiaron los términos</h1>
    <p>
      Actualizamos los términos de uso y la política de privacidad. Para seguir usando la app hace
      falta que los leas y los aceptes.
    </p>
    <app-legal-links />
    <p class="font-semibold text-error empty:hidden" role="alert" [textContent]="error()"></p>
    <div class="flex flex-wrap gap-2.5">
      <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="accept()">
        Leí y acepto los cambios
      </button>
      <button type="button" class="btn" [disabled]="busy()" (click)="signOut()">
        Cerrar sesión
      </button>
    </div>
    <p class="text-[0.875rem] text-ink-2">
      Si no estás de acuerdo, podés pedir una copia de tus datos o que borremos tu cuenta a
      <a class="underline underline-offset-4" [href]="'mailto:' + contact">{{ contact }}</a>.
    </p>
  </div>`,
})
export class AcceptTerms {
  readonly next = input<string>();
  protected readonly contact = CONTACT_EMAIL;
  protected readonly error = signal('');
  protected readonly busy = signal(false);
  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  readonly #session = inject(Session);

  protected accept(): Promise<void> {
    return this.#do(async () => {
      await firstValueFrom(
        this.#http.post<Me>('/api/auth/accept-terms', { termsVersion: TERMS_VERSION }),
      );
      await this.#session.refresh();
      await this.#router.navigateByUrl(this.next() ?? '/', { replaceUrl: true });
    });
  }

  protected signOut(): Promise<void> {
    return this.#do(() => this.#session.signOut());
  }

  async #do(action: () => Promise<unknown>): Promise<void> {
    this.busy.set(true);
    try {
      await action();
    } catch (error) {
      this.error.set(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }
}
