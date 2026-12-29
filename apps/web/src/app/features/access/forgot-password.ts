import { HttpClient } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  type ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { Session } from '../../core/session';
import { Countdown } from '../../shared/countdown';
import { Field, FormError } from '../../shared/field';
import { emailRule, messageOf, send } from '../../shared/forms';
import { Toasts } from '../../shared/toasts';

@Component({
  selector: 'app-forgot-password',
  imports: [Field, FormError, FormField, FormRoot, RouterLink],
  template: `<div class="access">
    <h1 #heading class="title-1 outline-none" tabindex="-1">
      {{ sent() ? 'Revisá tu correo' : 'Recuperar la contraseña' }}
    </h1>
    @if (sent()) {
      <p>
        Si hay una cuenta con <b class="wrap-anywhere">{{ form().value().email }}</b>, en unos
        minutos te llega un enlace para elegir otra contraseña.
      </p>
      <p class="text-[0.875rem] text-ink-2">
        El enlace vence en 30 minutos y sirve una sola vez. Si no lo ves, buscá en correo no
        deseado. Si pedís otro, el anterior deja de funcionar.
      </p>
      <div class="flex flex-wrap gap-2.5">
        <button type="button" class="btn" [disabled]="countdown.left() > 0" (click)="resend()">
          {{ countdown.left() ? 'Reenviar en ' + countdown.left() + ' s' : 'Reenviar el email' }}
        </button>
        @if (!me()) {
          <button type="button" class="btn" (click)="show(false)">Usar otro email</button>
        }
      </div>
    } @else {
      <p>
        @if (me(); as user) {
          Te mandamos un enlace a <b class="wrap-anywhere">{{ user.email }}</b> para que elijas
          otra.
        } @else {
          Escribí el email de tu cuenta. Te mandamos un enlace para que elijas otra.
        }
      </p>
      <form class="panel" [formRoot]="form" (submit)="ask()">
        @if (!me()) {
          <app-field
            label="Email"
            type="email"
            autocomplete="email"
            [plain]="true"
            [formField]="form.email"
          />
        }
        <app-form-error class="w-full" [form]="form" />
        <button class="btn btn-primary" [disabled]="form().submitting()">Enviar enlace</button>
      </form>
    }
    <p>
      @if (me()) {
        <a class="link" routerLink="/account/password">Volver</a>
      } @else {
        <a class="link" routerLink="/login">Volver a iniciar sesión</a>
      }
    </p>
  </div>`,
})
export class ForgotPassword {
  readonly #http = inject(HttpClient);
  readonly #toasts = inject(Toasts);
  readonly #injector = inject(Injector);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');
  protected readonly me = inject(Session).me;
  protected readonly sent = signal(false);
  protected readonly countdown = new Countdown();
  protected readonly form = form(signal({ email: this.me()?.email ?? '' }), (path) =>
    emailRule(path.email),
  );

  protected async ask(): Promise<void> {
    if (await send(this.form, () => this.#send())) this.show(true);
  }

  protected async resend(): Promise<void> {
    try {
      await this.#send();
      this.#toasts.show('Te mandamos otro enlace. El anterior ya no sirve');
    } catch (error) {
      this.#toasts.show(messageOf(error));
    }
  }

  protected show(sent: boolean): void {
    this.sent.set(sent);
    afterNextRender(() => this.heading().nativeElement.focus(), { injector: this.#injector });
  }

  async #send(): Promise<void> {
    await firstValueFrom(this.#http.post('/api/auth/forgot-password', this.form().value()));
    this.countdown.start(60);
  }
}
