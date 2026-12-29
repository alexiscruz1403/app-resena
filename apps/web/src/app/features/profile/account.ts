import { HttpClient } from '@angular/common/http';
import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Me } from '@vynlist/shared';
import { firstValueFrom } from 'rxjs';
import { Session } from '../../core/session';
import { CONTACT_EMAIL } from '../../shared/contact';
import { messageOf } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { Toasts } from '../../shared/toasts';
import { LegalLinks } from '../legal/legal-links';

@Component({
  selector: 'app-account',
  imports: [Icon, LegalLinks, RouterLink],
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
                ? 'Cualquier usuario de la app lo ve completo.'
                : 'Ahora es privado: los demás ven solo tu foto, tu nombre y tu usuario.'
            }}</small>
          </span>
        </label>
        <p class="text-[0.875rem] text-ink-2">
          @if (user.isPublic) {
            Si lo hacés privado, tus puntajes igual van a contar en el promedio general, sin tu
            nombre. Con pocas reseñas, el promedio puede delatar el tuyo.
          } @else {
            Si lo hacés público, todos ven tu descripción y, cuando estén, tus reseñas y tus
            puntajes.
          }
        </p>
      </section>
      <section class="panel">
        <h2 class="title-2">Contraseña</h2>
        <p>Para cambiarla te pedimos la actual.</p>
        <a class="btn" routerLink="/account/password"
          ><app-icon name="lock" [size]="18" />Cambiar contraseña</a
        >
      </section>
      <section class="panel">
        <h2 class="title-2">Tus datos</h2>
        <p>
          Para recibir una copia de tus datos o borrar tu cuenta, escribinos desde
          <b class="font-semibold wrap-anywhere">{{ user.email }}</b> a
          <a class="underline underline-offset-4 wrap-anywhere" [href]="'mailto:' + contact">{{
            contact
          }}</a>.
        </p>
      </section>
      <section class="panel">
        <h2 class="title-2">Sesión</h2>
        <p>Entraste como &#64;{{ user.username }}.</p>
        <button type="button" class="btn" [disabled]="busy()" (click)="signOut()">
          <app-icon name="exit" [size]="18" />Cerrar sesión
        </button>
      </section>
      @if (user.role === 'admin') {
        <section class="panel">
          <h2 class="title-2">Administración</h2>
          <div class="flex flex-wrap gap-2.5">
            <a class="btn" routerLink="/admin/platform"
              ><app-icon name="shield" [size]="18" />Registro e invitaciones</a
            >
            <a class="btn" routerLink="/admin/resources"
              ><app-icon name="disc" [size]="18" />Recursos del catálogo</a
            >
          </div>
        </section>
      }
      <app-legal-links />
    }
  </div>`,
})
export class Account {
  readonly #http = inject(HttpClient);
  readonly #session = inject(Session);
  readonly #toasts = inject(Toasts);
  protected readonly me = this.#session.me;
  protected readonly contact = CONTACT_EMAIL;
  protected readonly busy = signal(false);

  protected async setPublic(isPublic: boolean, toggle?: HTMLInputElement): Promise<void> {
    this.busy.set(true);
    try {
      this.#session.set(await firstValueFrom(this.#http.patch<Me>('/api/me', { isPublic })));
      this.#toasts.show(isPublic ? 'Tu perfil es público' : 'Tu perfil es privado', () =>
        this.setPublic(!isPublic),
      );
    } catch (error) {
      if (toggle) toggle.checked = !isPublic;
      this.#toasts.show(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }

  protected async signOut(): Promise<void> {
    this.busy.set(true);
    try {
      await this.#session.signOut();
      this.#toasts.show('Cerraste la sesión');
    } catch (error) {
      this.#toasts.show(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }
}
