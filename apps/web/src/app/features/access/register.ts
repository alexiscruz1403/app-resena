import { HttpClient, httpResource } from '@angular/common/http';
import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { form, FormField, FormRoot, validate } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  type InvitationStatus,
  NAME_MAX,
  type RegistrationStatus,
  TERMS_VERSION,
  USERNAME_MAX,
  USERNAME_PATTERN,
} from '@vinlist/shared';
import { firstValueFrom } from 'rxjs';
import { Checkbox, Field, FormError } from '../../shared/field';
import { emailRule, filled, newPasswordRule, rule, send } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { LoadError } from '../../shared/notices';
import { LegalLinks } from '../legal/legal-links';
import { RegisterDraft } from './register-draft';

const PROBLEMS = {
  expired: [
    'La invitación venció',
    'Las invitaciones duran 7 días. Pedile otra a quien te invitó.',
  ],
  used: [
    'Esta invitación ya se usó',
    'Cada invitación sirve para una sola cuenta. Si la cuenta es tuya, iniciá sesión.',
  ],
  revoked: [
    'Esta invitación ya no sirve',
    'Quien te invitó la anuló. Si creés que es un error, pedile otra.',
  ],
  unknown: [
    'No encontramos la invitación',
    'Revisá que el enlace esté completo, o pedile otro a quien te invitó.',
  ],
  full: [
    'No quedan lugares',
    'La app admite pocos invitados y ya están todos. Quien la administra puede avisarte si se libera un lugar.',
  ],
  closed: [
    'Hace falta una invitación',
    'Las cuentas se crean con el enlace que manda quien administra la app. Si te invitaron, abrilo desde el mensaje.',
  ],
} as const;

/** With an invitation in `/invite#token`, or without one in `/register` when it is open. */
@Component({
  selector: 'app-register',
  imports: [
    Checkbox,
    Field,
    FormError,
    FormField,
    FormRoot,
    Icon,
    LegalLinks,
    LoadError,
    RouterLink,
  ],
  template: `<div class="access">
    @if (problem(); as p) {
      <app-icon class="text-ink-2" name="warning" [size]="32" />
      <h1 class="title-1">{{ p[0] }}</h1>
      <p>{{ p[1] }}</p>
      <p><a class="btn btn-primary" routerLink="/login">Iniciar sesión</a></p>
    } @else if (status() === 'error') {
      <h1 class="sr-only">Crear cuenta</h1>
      <app-load-error heading="No pudimos comprobar la invitación" (retry)="retry()" />
    } @else if (status() === 'loading') {
      <p class="after-200ms" role="status">Comprobando la invitación…</p>
    } @else {
      <h1 class="title-1">Creá tu cuenta</h1>
      <p>
        {{
          token()
            ? 'Te invitaron a puntuar y reseñar música con un grupo chico.'
            : 'Para puntuar y reseñar música con un grupo chico.'
        }}
      </p>
      <form class="panel" [formRoot]="form" (submit)="register()">
        <app-field
          label="Nombre"
          autocomplete="nickname"
          hint="Es lo que ven los demás. No hace falta que sea el completo."
          [limit]="nameMax"
          [formField]="form.name"
        />
        <app-field
          label="Usuario"
          autocomplete="username"
          hint="De 3 a 20 letras minúsculas, números o guion bajo. Después no se puede cambiar."
          [limit]="usernameMax"
          [plain]="true"
          [formField]="form.username"
        />
        <app-field
          label="Email"
          type="email"
          autocomplete="email"
          hint="Te mandamos un código para confirmarlo. No lo ve nadie más."
          [plain]="true"
          [formField]="form.email"
        />
        <app-field
          label="Contraseña"
          type="password"
          autocomplete="new-password"
          hint="Al menos 10 caracteres."
          [formField]="form.password"
        />
        <div>
          <app-checkbox [formField]="form.terms"
            >Tengo 18 años o más. Leí y acepto los términos de uso y la política de privacidad, y
            que mis datos se guarden y mi email se procese en Estados Unidos, donde están el
            servidor y el servicio que manda los mensajes sobre mi cuenta</app-checkbox
          >
          <app-legal-links class="mt-1.5" />
        </div>
        <app-form-error class="w-full" [form]="form" />
        <button class="btn btn-primary" [disabled]="form().submitting()">
          {{ form().submitting() ? 'Creando la cuenta…' : 'Crear cuenta' }}
        </button>
        <p class="text-[0.875rem] text-ink-2">
          Tu perfil empieza privado. Podés cambiarlo cuando quieras.
        </p>
      </form>
      <p>¿Ya tenés cuenta? <a class="link" routerLink="/login">Iniciar sesión</a></p>
    }
  </div>`,
})
export class Register {
  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  readonly #route = inject(ActivatedRoute);
  readonly #draft = inject(RegisterDraft);
  protected readonly nameMax = NAME_MAX;
  protected readonly usernameMax = USERNAME_MAX;

  readonly #invited = this.#route.snapshot.routeConfig?.path === 'invite';
  readonly #fragment = toSignal(this.#route.fragment);
  /** After the #, so it never reaches a server log. */
  protected readonly token = computed(() => (this.#invited && this.#fragment()) || undefined);

  readonly #invitation = httpResource<InvitationStatus>(() =>
    this.token() ? `/api/invitations/${encodeURIComponent(this.token()!)}` : undefined,
  );
  readonly #registration = httpResource<RegistrationStatus>(() =>
    this.#invited ? undefined : '/api/registration',
  );

  protected readonly status = computed(() => {
    if (this.#invited && !this.token()) return 'unknown';
    if (this.#invitation.error() || this.#registration.error()) return 'error';
    if (this.#invitation.hasValue()) return this.#invitation.value().status;
    if (!this.#registration.hasValue()) return 'loading';
    const { open, full } = this.#registration.value();
    return !open ? 'closed' : full ? 'full' : 'ok';
  });
  protected readonly problem = computed(
    () => (PROBLEMS as Partial<Record<string, readonly [string, string]>>)[this.status()],
  );

  protected readonly form = form(this.#draft.model, (path) => {
    filled(path.name, 'Escribí un nombre. Es lo que ven los demás.');
    rule(path.username, (value) => {
      if (!value) return 'Elegí un usuario.';
      return (
        !USERNAME_PATTERN.test(value) &&
        'Usá de 3 a 20 letras minúsculas sin tilde, números o guion bajo.'
      );
    });
    emailRule(path.email);
    newPasswordRule(path.password);
    validate(path.terms, ({ value }) =>
      value()
        ? undefined
        : { kind: 'rule', message: 'Para crear la cuenta hace falta que los aceptes.' },
    );
  });

  protected retry(): void {
    this.#invitation.reload();
    this.#registration.reload();
  }

  protected register(): Promise<boolean> {
    return send(this.form, async () => {
      const { terms: _terms, ...body } = this.form().value();
      await firstValueFrom(
        this.#http.post('/api/auth/register', {
          ...body,
          invitation: this.token(),
          termsVersion: TERMS_VERSION,
        }),
      );
      this.#draft.clear();
      await this.#router.navigate(['/confirm-email'], { replaceUrl: true });
    });
  }
}
