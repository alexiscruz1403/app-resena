import { inject, Injectable } from '@angular/core';
import { Router } from '@angular/router';
import { Confirm } from '../shared/confirm';
import { pluralize } from '../shared/text';
import { Connection } from './connection';
import { Copies } from './copies';
import { Session } from './session';
import { Sync } from './sync';

const DOWNLOADS = 'Se borran las descargas de este dispositivo.';

/** Nothing is lost without saying it: first the changes are chosen or sent (OFF-4). */
@Injectable({ providedIn: 'root' })
export class SignOut {
  readonly #session = inject(Session);
  readonly #sync = inject(Sync);
  readonly #copies = inject(Copies);
  readonly #connection = inject(Connection);
  readonly #confirm = inject(Confirm);
  readonly #router = inject(Router);

  /** True when it went out. */
  async ask(): Promise<boolean> {
    if (!this.#connection.online()) return this.#askOffline();
    const [conflict] = this.#sync.conflicts();
    if (conflict) {
      const go = await this.#confirm.ask({
        heading: 'Falta elegir una versión',
        text: [
          `${conflict.name ? `“${conflict.name}”` : 'Una reseña'} tiene dos versiones distintas. Elegí una en Guardados antes de salir.`,
        ],
        action: 'Ir a Guardados',
      });
      if (go) await this.#router.navigate(['/saved']);
      return false;
    }
    const waiting = this.#sync.waiting().length;
    const rejected = this.#sync.rejected().length;
    const sent =
      waiting === 1
        ? 'Tu cambio pendiente se envía antes de salir. '
        : waiting > 1
          ? `Tus ${waiting} cambios pendientes se envían antes de salir. `
          : '';
    const sure = await this.#confirm.ask(
      rejected
        ? {
            heading: 'Hay cambios que no se pudieron enviar',
            text: [
              `${sent}${pluralize(rejected, 'cambio no se aceptó y se pierde', 'cambios no se aceptaron y se pierden')}. Podés verlos en Guardados.`,
              DOWNLOADS,
            ],
            action: 'Salir y perderlos',
            danger: true,
          }
        : {
            heading: '¿Cerrar sesión?',
            text: [`${sent}${DOWNLOADS} Tus reseñas quedan en tu cuenta.`],
            action: waiting ? 'Sincronizar y salir' : 'Cerrar sesión',
          },
    );
    if (!sure) return false;
    await this.#sync.send();
    // Something could not be sent, or needs a choice: it is asked again with what there is now.
    const { length } = this.#sync.waiting();
    if (length || this.#sync.conflicts().length || this.#sync.rejected().length > rejected) {
      if (length && this.#connection.online()) this.#connection.probe();
      return length ? this.#askLosing(length) : this.ask();
    }
    await this.#leave();
    return true;
  }

  async #askOffline(): Promise<boolean> {
    const { length } = this.#sync.changes();
    if (length) return this.#askLosing(length);
    const sure = await this.#confirm.ask({
      heading: '¿Cerrar sesión?',
      text: [`Para volver a entrar vas a necesitar conexión. ${DOWNLOADS}`],
      action: 'Cerrar sesión',
    });
    if (sure) await this.#leave();
    return sure;
  }

  async #askLosing(count: number): Promise<boolean> {
    const sure = await this.#confirm.ask({
      heading: 'Hay cambios sin enviar',
      text: [
        count === 1
          ? `${this.#connection.problem()} No se puede enviar 1 cambio. Si salís ahora, se pierde.`
          : `${this.#connection.problem()} No se pueden enviar ${count} cambios. Si salís ahora, se pierden.`,
      ],
      action: 'Salir y perderlos',
      danger: true,
    });
    if (sure) await this.#leave();
    return sure;
  }

  async #leave(): Promise<void> {
    if (this.#connection.online()) {
      try {
        await this.#session.signOut();
        await this.#sync.forget();
        return;
      } catch (error) {
        // The device is left anyway only when nobody answers.
        if (this.#connection.online()) throw error;
      }
    }
    // The session of the server is closed before anything else is asked.
    this.#copies.leaveLater();
    await this.#sync.forget();
    this.#session.set(null);
    await this.#router.navigate(['/login']);
  }
}
