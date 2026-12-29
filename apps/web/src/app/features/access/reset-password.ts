import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Session } from '../../core/session';
import { Field, FormError } from '../../shared/field';
import { codeOf, newPasswordRule, send } from '../../shared/forms';
import { Icon } from '../../shared/icon';

@Component({
  selector: 'app-reset-password',
  imports: [Field, FormError, FormField, FormRoot, Icon, RouterLink],
  template: `<div class="access">
    @if (expired() || !token()) {
      <app-icon class="text-ink-2" name="clock" [size]="32" />
      <h1 class="title-1">Este enlace ya no sirve</h1>
      <p>
        Venció, ya se usó o pediste otro después. Los enlaces duran 30 minutos y sirven una sola
        vez.
      </p>
      <p><a class="btn btn-primary" routerLink="/forgot-password">Pedir otro enlace</a></p>
    } @else {
      <h1 class="title-1">Elegí una contraseña nueva</h1>
      <form class="panel" [formRoot]="form" (submit)="save()">
        <app-field
          label="Contraseña nueva"
          type="password"
          autocomplete="new-password"
          hint="Al menos 10 caracteres. Una frase que recuerdes sirve."
          [formField]="form.password"
        />
        <p class="text-[0.875rem] text-ink-2">
          Se cierran todas tus sesiones y vas a tener que entrar con la contraseña nueva.
        </p>
        <app-form-error class="w-full" [form]="form" />
        <button class="btn btn-primary" [disabled]="form().submitting()">Guardar contraseña</button>
      </form>
    }
  </div>`,
})
export class ResetPassword {
  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  readonly #session = inject(Session);
  readonly #fragment = toSignal(inject(ActivatedRoute).fragment);
  protected readonly token = computed(() => this.#fragment() ?? '');
  protected readonly expired = signal(false);
  protected readonly form = form(signal({ password: '' }), (path) =>
    newPasswordRule(path.password),
  );

  protected save(): Promise<boolean> {
    return send(this.form, async () => {
      try {
        await firstValueFrom(
          this.#http.post('/api/auth/reset-password', {
            token: this.token(),
            password: this.form().value().password,
          }),
        );
      } catch (error) {
        // A link cut in half has the wrong shape.
        if (['invalid_link', 'invalid_data'].includes(codeOf(error) ?? '')) this.expired.set(true);
        throw error;
      }
      this.#session.set(null);
      await this.#router.navigate(['/login'], {
        queryParams: { notice: 'reset' },
        replaceUrl: true,
      });
    });
  }
}
