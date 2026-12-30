import { HttpClient, httpResource } from '@angular/common/http';
import {
  afterNextRender,
  Component,
  effect,
  type ElementRef,
  inject,
  Injector,
  signal,
  viewChild,
} from '@angular/core';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import { Router } from '@angular/router';
import type { Pending } from '@vinlist/shared';
import { firstValueFrom } from 'rxjs';
import { Session } from '../../core/session';
import { Countdown } from '../../shared/countdown';
import { Field, FormError } from '../../shared/field';
import { codeOf, emailRule, messageOf, rule, send } from '../../shared/forms';
import { LoadError } from '../../shared/notices';
import { Toasts } from '../../shared/toasts';

/** A code and not a link: in the installed app, the link would open the browser. */
@Component({
  selector: 'app-confirm-email',
  imports: [Field, FormError, FormField, FormRoot, LoadError],
  template: `<div class="access">
    @if (pending.hasValue()) {
      <h1 #heading class="title-1 outline-none" tabindex="-1">
        {{ correcting() ? 'Corregir el email' : 'Confirmá tu email' }}
      </h1>
      @if (correcting()) {
        <p>Te mandamos un código nuevo a esta dirección. El anterior deja de servir.</p>
        <form class="panel" [formRoot]="emailForm" (submit)="correct()">
          <app-field
            label="Email"
            type="email"
            autocomplete="email"
            [plain]="true"
            [formField]="emailForm.email"
          />
          <app-form-error class="w-full" [form]="emailForm" />
          <div class="flex flex-wrap gap-2.5">
            <button
              class="btn btn-primary"
              [disabled]="emailForm().submitting() || countdown.left() > 0"
            >
              {{
                countdown.left() ? 'Enviar código en ' + countdown.left() + ' s' : 'Enviar código'
              }}
            </button>
            <button type="button" class="btn" (click)="show(false)">Cancelar</button>
          </div>
        </form>
      } @else {
        <p>
          Te mandamos un código de 6 números a
          <b class="wrap-anywhere">{{ pending.value().email }}</b>. Escribilo para terminar de crear
          la cuenta.
        </p>
        <form class="panel" [formRoot]="codeForm" (submit)="confirm()">
          <app-field
            label="Código"
            autocomplete="one-time-code"
            hint="Vence en 15 minutos."
            [code]="true"
            [limit]="7"
            [formField]="codeForm.code"
          />
          <app-form-error class="w-full" [form]="codeForm" />
          <button class="btn btn-primary" [disabled]="codeForm().submitting()">Confirmar</button>
        </form>
        <p class="text-[0.875rem] text-ink-2">
          Si no llega, buscá en correo no deseado o revisá que el email esté bien escrito.
        </p>
        <div class="flex flex-wrap gap-2.5">
          <button type="button" class="btn" [disabled]="countdown.left() > 0" (click)="resend()">
            {{ countdown.left() ? 'Reenviar en ' + countdown.left() + ' s' : 'Pedir otro código' }}
          </button>
          <button type="button" class="btn" (click)="show(true)">Corregir el email</button>
        </div>
      }
    } @else if (pending.isLoading()) {
      <p class="after-200ms" role="status">Cargando…</p>
    } @else {
      <h1 class="sr-only">Confirmá tu email</h1>
      <app-load-error heading="No pudimos cargar tu registro" (retry)="pending.reload()" />
    }
  </div>`,
})
export class ConfirmEmail {
  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  readonly #session = inject(Session);
  readonly #toasts = inject(Toasts);
  readonly #injector = inject(Injector);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');

  protected readonly pending = httpResource<Pending>(() => '/api/auth/pending');
  protected readonly countdown = new Countdown();
  protected readonly correcting = signal(false);

  protected readonly codeForm = form(signal({ code: '' }), (path) => {
    rule(path.code, (value) => {
      const code = value.replace(/\s/g, '');
      if (!code) return 'Escribí el código que te llegó.';
      return !/^\d{6}$/.test(code) && 'El código tiene 6 números.';
    });
  });
  readonly #email = signal({ email: '' });
  protected readonly emailForm = form(this.#email, (path) => emailRule(path.email));

  constructor() {
    effect(() => {
      if (this.pending.hasValue()) this.countdown.start(this.pending.value().resendIn);
      else if (codeOf(this.pending.error()) === 'nothing_pending') {
        void this.#router.navigate(['/login'], { replaceUrl: true });
      }
    });
  }

  protected show(correcting: boolean): void {
    this.#email.set({ email: this.pending.value()!.email });
    this.correcting.set(correcting);
    afterNextRender(() => this.heading()?.nativeElement.focus(), { injector: this.#injector });
  }

  protected confirm(): Promise<boolean> {
    return send(this.codeForm, async () => {
      const code = this.codeForm().value().code.replace(/\s/g, '');
      await firstValueFrom(this.#http.post('/api/auth/confirm-email', { code }));
      await this.#session.refresh();
      await this.#router.navigate(['/'], { replaceUrl: true });
      this.#toasts.show('Email confirmado. Tu cuenta está lista');
    });
  }

  protected async resend(): Promise<void> {
    try {
      this.pending.set(
        await firstValueFrom(this.#http.post<Pending>('/api/auth/resend-code', null)),
      );
      this.#toasts.show('Te mandamos otro código. El anterior ya no sirve');
    } catch (error) {
      this.#toasts.show(messageOf(error));
    }
  }

  protected async correct(): Promise<void> {
    const sent = await send(this.emailForm, async () => {
      this.pending.set(
        await firstValueFrom(
          this.#http.post<Pending>('/api/auth/correct-email', this.emailForm().value()),
        ),
      );
    });
    if (!sent) return;
    this.show(false);
    this.#toasts.show('Te mandamos un código nuevo');
  }
}
