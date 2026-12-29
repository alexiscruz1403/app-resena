import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Session } from '../../core/session';
import { Field, FormError } from '../../shared/field';
import { filled, newPasswordRule, send } from '../../shared/forms';
import { Toasts } from '../../shared/toasts';

@Component({
  selector: 'app-change-password',
  imports: [Field, FormError, FormField, FormRoot, RouterLink],
  template: `<div class="page">
    <h1 class="title-1">Cambiar contraseña</h1>
    <form class="grid max-w-[30rem] justify-items-start gap-4" [formRoot]="form" (submit)="save()">
      <!-- For the password manager to know which account it is. -->
      <input
        class="sr-only"
        type="text"
        autocomplete="username"
        tabindex="-1"
        aria-hidden="true"
        readonly
        [value]="me()?.email"
      />
      <app-field
        label="Contraseña actual"
        type="password"
        autocomplete="current-password"
        [formField]="form.currentPassword"
      />
      <a class="link" routerLink="/forgot-password">Olvidé mi contraseña</a>
      <app-field
        label="Contraseña nueva"
        type="password"
        autocomplete="new-password"
        hint="Al menos 10 caracteres. Una frase que recuerdes sirve."
        [formField]="form.newPassword"
      />
      <p class="text-[0.875rem] text-ink-2">
        Se cierra tu sesión en los demás dispositivos. En este seguís conectado.
      </p>
      <app-form-error class="w-full" [form]="form" />
      <div class="flex flex-wrap gap-2.5">
        <button class="btn btn-primary" [disabled]="form().submitting()">Cambiar contraseña</button>
        <a class="btn" routerLink="/account">Cancelar</a>
      </div>
    </form>
  </div>`,
})
export class ChangePassword {
  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  readonly #toasts = inject(Toasts);
  protected readonly me = inject(Session).me;
  protected readonly form = form(signal({ currentPassword: '', newPassword: '' }), (path) => {
    filled(path.currentPassword, 'Escribí tu contraseña actual.');
    newPasswordRule(path.newPassword);
  });

  protected save(): Promise<boolean> {
    return send(this.form, async () => {
      await firstValueFrom(this.#http.post('/api/auth/change-password', this.form().value()));
      await this.#router.navigate(['/account']);
      this.#toasts.show('Contraseña cambiada. Cerramos tus otras sesiones');
    });
  }
}
