import { HttpClient, httpResource } from '@angular/common/http';
import { Component, computed, inject, input, signal } from '@angular/core';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import type { RegistrationStatus, SignInResponse } from '@vynlist/shared';
import { firstValueFrom } from 'rxjs';
import { Connection } from '../../core/connection';
import { Session } from '../../core/session';
import { Field, FormError } from '../../shared/field';
import { emailRule, filled, send } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { OfflineNotice } from '../../shared/notices';
import { LegalLinks } from '../legal/legal-links';

const NOTICES: Record<string, { heading: string; text: string }> = {
  closed: {
    heading: 'Se cerró la sesión en este dispositivo',
    text: 'Venció o cambiaste la contraseña desde otro. Volvé a entrar para seguir.',
  },
  reset: {
    heading: 'Contraseña cambiada',
    text: 'Cerramos todas tus sesiones. Entrá con la contraseña nueva.',
  },
};

@Component({
  selector: 'app-login',
  imports: [Field, FormError, FormField, FormRoot, Icon, LegalLinks, OfflineNotice, RouterLink],
  template: `<div class="access">
    <h1 class="title-1">Iniciar sesión</h1>
    @if (!connection.online()) {
      <app-offline-notice class="w-full" detail="Para entrar hace falta conexión." />
    }
    @if (shownNotice(); as n) {
      <div class="flex gap-3 rounded-base bg-surface-2 px-4 py-3.5" role="status">
        <app-icon class="mt-0.5" [name]="notice() === 'reset' ? 'done' : 'lock'" />
        <div>
          <h2 class="font-bold">{{ n.heading }}</h2>
          <p>{{ n.text }}</p>
        </div>
      </div>
    }
    <form class="panel" [formRoot]="form" (submit)="signIn()">
      <app-field
        label="Email"
        type="email"
        autocomplete="email"
        [formField]="form.email"
        [plain]="true"
      />
      <app-field
        label="Contraseña"
        type="password"
        autocomplete="current-password"
        [formField]="form.password"
      />
      <a class="link" routerLink="/forgot-password">Olvidé mi contraseña</a>
      <app-form-error class="w-full" [form]="form" />
      <button class="btn btn-primary" [disabled]="form().submitting()">
        {{ form().submitting() ? 'Entrando…' : 'Iniciar sesión' }}
      </button>
    </form>
    @if (open()) {
      <p>¿No tenés cuenta? <a class="link" routerLink="/register">Crear una</a></p>
    } @else {
      <p class="text-[0.875rem] text-ink-2">
        Para crear una cuenta hace falta una invitación. Si te invitaron, abrí el enlace que
        recibiste.
      </p>
    }
    <app-legal-links />
  </div>`,
})
export class Login {
  /** Where the person was going. */
  readonly next = input<string>();
  readonly notice = input<string>();
  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  readonly #session = inject(Session);

  protected readonly connection = inject(Connection);
  protected readonly shownNotice = computed(() => NOTICES[this.notice() ?? '']);
  readonly #registration = httpResource<RegistrationStatus>(() => '/api/registration');
  protected readonly open = computed(
    () => this.#registration.hasValue() && this.#registration.value().open,
  );
  protected readonly form = form(signal({ email: '', password: '' }), (path) => {
    emailRule(path.email);
    filled(path.password, 'Escribí tu contraseña.');
  });

  protected signIn(): Promise<boolean> {
    return send(this.form, async () => {
      const { status } = await firstValueFrom(
        this.#http.post<SignInResponse>('/api/auth/sign-in', this.form().value()),
      );
      if (status === 'unconfirmed') return this.#router.navigate(['/confirm-email']);
      await this.#session.refresh();
      return this.#router.navigateByUrl(this.next() ?? '/');
    });
  }
}
