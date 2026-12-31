import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Me, Notices as NoticesData } from '@vinlist/shared';
import { firstValueFrom } from 'rxjs';
import { KeptLists } from '../../core/kept-lists';
import { Notices } from '../../core/notices';
import { Install } from '../../core/install';
import { Session } from '../../core/session';
import { SignOut } from '../../core/sign-out';
import { Theme } from '../../core/theme';
import { Confirm } from '../../shared/confirm';
import { messageOf } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { Toasts } from '../../shared/toasts';
import { pluralize } from '../../shared/text';
import { LegalLinks } from '../legal/legal-links';
import { BlockedPeople } from './blocked-people';
import { OwnData } from './own-data';

@Component({
  selector: 'app-account',
  imports: [BlockedPeople, Icon, LegalLinks, OwnData, RouterLink],
  styleUrl: '../../shared/switch.css',
  template: `<div class="page">
    <h1 class="title-1">Cuenta</h1>
    @if (me(); as user) {
      <section class="panel">
        <h2 class="title-2">Privacidad</h2>
        <label class="flex min-h-11 cursor-pointer items-center gap-3.5">
          <input
            #toggle
            type="checkbox"
            role="switch"
            class="switch"
            aria-describedby="privacy-hint"
            [checked]="user.isPublic"
            [disabled]="busy()"
            (change)="setPublic(toggle.checked, toggle)"
          />
          <span>
            <b class="block font-semibold">Perfil público</b>
            <small class="block text-[0.875rem] text-ink-2" id="privacy-hint">{{
              user.isPublic
                ? 'Cualquier usuario de la app lo ve completo y puede seguirte.'
                : 'Ahora es privado: lo ven completo solo tus seguidores. Los demás ven tu foto, tu nombre y tu usuario.'
            }}</small>
          </span>
        </label>
        <p class="text-[0.875rem] text-ink-2">
          @if (user.isPublic) {
            Si lo hacés privado, tus puntajes igual van a contar en el promedio general, sin tu
            nombre. Con pocas reseñas, el promedio puede delatar el tuyo.
          } @else {
            Si lo hacés público, todos ven tu descripción, tus reseñas y tus puntajes. Mientras es
            privado, tus puntajes igual cuentan en el promedio general, sin tu nombre. Con pocas
            reseñas, el promedio puede delatar el tuyo.
          }
        </p>
      </section>
      <app-blocked-people />
      <section class="panel">
        <h2 class="title-2">Contraseña</h2>
        <p>Para cambiarla te pedimos la actual.</p>
        <a class="btn" routerLink="/account/password"
          ><app-icon name="lock" [size]="18" />Cambiar contraseña</a
        >
      </section>
      <app-own-data [user]="user" />
      <section class="panel">
        <h2 class="title-2">Apariencia</h2>
        <label class="flex min-h-11 cursor-pointer items-center gap-3.5">
          <input
            type="checkbox"
            role="switch"
            class="switch"
            aria-describedby="theme-hint"
            [checked]="theme.dark()"
            (change)="theme.toggle()"
          />
          <span>
            <b class="block font-semibold">Tema oscuro</b>
            <small class="block text-[0.875rem] text-ink-2" id="theme-hint"
              >Se recuerda en este dispositivo.</small
            >
          </span>
        </label>
      </section>
      <section class="panel">
        <h2 class="title-2">
          {{
            install.installed()
              ? 'App instalada'
              : install.installing()
                ? 'Instalando la app…'
                : 'Instalar la app'
          }}
        </h2>
        @if (install.installed()) {
          <p>Tus descargas se conservan en este dispositivo.</p>
        } @else if (install.installing()) {
          <p>Cuando termine vas a ver su ícono en el dispositivo.</p>
        } @else {
          <p>Se abre desde su ícono y conserva tus descargas.</p>
          <a class="btn" routerLink="/install"
            ><app-icon name="download" [size]="18" />Ver cómo instalarla</a
          >
        }
      </section>
      <section class="panel">
        <h2 class="title-2">Sesión</h2>
        <p>
          Entraste como &#64;{{ user.username }}. Al salir se borran las descargas de este
          dispositivo.
        </p>
        <button type="button" class="btn" [disabled]="busy()" (click)="signOut()">
          <app-icon name="exit" [size]="18" />Cerrar sesión
        </button>
      </section>
      @if (user.role === 'admin') {
        <section class="panel">
          <h2 class="title-2">Administración</h2>
          <p>Actividad, denuncias, recursos del catálogo y estado de la app.</p>
          <a class="btn" routerLink="/admin"
            ><app-icon name="chart" [size]="18" />Abrir el panel
            @if (notices.current().reports) {
              <span class="count-badge"
                >{{ notices.current().reports
                }}<span class="sr-only"> denuncias por revisar</span></span
              >
            }
          </a>
        </section>
      }
      <app-legal-links />
    }
  </div>`,
})
export class Account {
  readonly #http = inject(HttpClient);
  readonly #session = inject(Session);
  readonly #signOut = inject(SignOut);
  readonly #toasts = inject(Toasts);
  protected readonly theme = inject(Theme);
  protected readonly install = inject(Install);
  readonly #confirm = inject(Confirm);
  readonly #lists = inject(KeptLists);
  protected readonly notices = inject(Notices);
  protected readonly me = this.#session.me;
  protected readonly busy = signal(false);

  protected async setPublic(isPublic: boolean, toggle?: HTMLInputElement): Promise<void> {
    this.busy.set(true);
    try {
      const requests = isPublic ? await this.#requests() : 0;
      if (requests && !(await this.#acceptAll(requests))) {
        if (toggle) toggle.checked = false;
        return;
      }
      this.#session.set(await firstValueFrom(this.#http.patch<Me>('/api/me', { isPublic })));
      this.#lists.clear();
      this.notices.refresh();
      if (requests) {
        const accepted = pluralize(requests, 'solicitud', 'solicitudes');
        this.#toasts.show(`Tu perfil es público. Aceptaste ${accepted}`);
      } else {
        this.#toasts.show(
          isPublic ? 'Tu perfil es público' : 'Tu perfil es privado. Conservás tus seguidores',
          () => this.setPublic(!isPublic),
        );
      }
    } catch (error) {
      if (toggle) toggle.checked = !isPublic;
      this.#toasts.show(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }

  async #requests(): Promise<number> {
    const { requests } = await firstValueFrom(this.#http.get<NoticesData>('/api/me/notices'));
    return requests;
  }

  /** Being private again would not take back what they saw. */
  #acceptAll(requests: number): Promise<boolean> {
    return this.#confirm.ask({
      heading: '¿Hacer público tu perfil?',
      text: [
        requests === 1
          ? 'También aceptás la solicitud de seguimiento que tenés pendiente.'
          : `También aceptás las ${requests} solicitudes de seguimiento que tenés pendientes.`,
        'Si después volvés a privado, van a seguir siendo tus seguidores hasta que los elimines.',
      ],
      action: 'Hacerlo público',
    });
  }

  protected async signOut(): Promise<void> {
    this.busy.set(true);
    try {
      if (await this.#signOut.ask()) this.#toasts.show('Cerraste la sesión');
    } catch (error) {
      this.#toasts.show(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }
}
