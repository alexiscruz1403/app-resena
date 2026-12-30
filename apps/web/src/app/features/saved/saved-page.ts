import { Component, computed, type ElementRef, inject, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { formatScore } from '@vynlist/shared';
import { Connection } from '../../core/connection';
import type { QueuedChange, SavedRecord } from '../../core/database';
import { LocalDb } from '../../core/local-db';
import { Saved } from '../../core/saved';
import { Sync } from '../../core/sync';
import { Confirm } from '../../shared/confirm';
import { Cover } from '../../shared/cover';
import { Icon } from '../../shared/icon';
import { OfflineNotice } from '../../shared/notices';
import { formatRecent, pluralize } from '../../shared/text';
import { Toasts } from '../../shared/toasts';
import { calledOf, Conflict } from '../reviews/conflict';

const nameOf = (change: QueuedChange): string => {
  const { kind, type, score, body, base } = change;
  const called = calledOf(change);
  if (kind === 'release') {
    return type === 'remove' ? `Borrar la reseña de ${called}` : `Reseña de ${called}`;
  }
  if (score === null && body === null) return `Borrar la reseña de ${called}`;
  if (score === base.score) return `Comentario en ${called}`;
  return score === null ? `Quitar el puntaje de ${called}` : `Puntaje de ${called}`;
};
const sizeText = (bytes: number) =>
  bytes < 1_000_000
    ? `${Math.max(1, Math.round(bytes / 1000))} KB`
    : `${(bytes / 1_000_000).toFixed(1).replace('.', ',')} MB`;

/** What is in the device: the changes to send and the records (OFF-4, OFF-5, OFF-7). */
@Component({
  selector: 'app-saved-page',
  imports: [Conflict, Cover, Icon, OfflineNotice, RouterLink],
  template: `<div class="page">
    <h1 #title class="title-1 outline-none" tabindex="-1">Guardados</h1>
    @if (!connection.online()) {
      <app-offline-notice detail="Podés puntuar y comentar lo que guardaste." />
    }
    @if (!db.available()) {
      <p class="rounded-base bg-warning px-4 py-3 text-on-warning">
        Este navegador no deja guardar en el dispositivo. Pasa en las ventanas privadas. Podés
        seguir usando la app con conexión.
      </p>
    }
    @for (change of sync.conflicts(); track change.seq) {
      <app-conflict [change]="change" (chosen)="title.focus({ preventScroll: true })" />
    }
    @if (sync.rejected().length) {
      <section class="panel">
        <h2 class="title-2">{{ rejectedTitle() }}</h2>
        <ul class="w-full">
          @for (change of sync.rejected(); track change.seq) {
            <li class="grid gap-2.5 border-t border-line py-3 first:border-0">
              <div class="flex items-start gap-3">
                <p class="min-w-0 flex-1 wrap-anywhere">
                  <b class="block font-semibold">{{ name(change) }}</b>
                  <span class="text-error">{{ change.problem }}</span>
                  @if (change.body) {
                    <span class="mt-1 block whitespace-pre-line">“{{ change.body }}”</span>
                  }
                </p>
                @if (scoreOf(change); as score) {
                  <b class="score text-[1.625rem] text-primary-text">{{ score }}</b>
                }
              </div>
              <div class="flex flex-wrap gap-2">
                <button
                  type="button"
                  class="btn"
                  [disabled]="!connection.online() || sync.sending()"
                  [attr.aria-label]="'Reintentar: ' + name(change)"
                  (click)="sync.retry(change)"
                >
                  Reintentar
                </button>
                <button
                  type="button"
                  class="btn"
                  [attr.aria-label]="'Descartar: ' + name(change)"
                  (click)="discard(change)"
                >
                  Descartar
                </button>
              </div>
            </li>
          }
        </ul>
      </section>
    }
    <section class="panel">
      <div role="status">
        <h2 class="title-2">{{ pendingTitle() }}</h2>
      </div>
      @if (sync.waiting().length) {
        <ul class="w-full">
          @for (change of sync.waiting(); track change.seq) {
            <li class="flex items-center gap-3 border-t border-line py-2.5 first:border-0">
              <app-icon class="text-ink-2" name="clock" [size]="18" />
              <p class="min-w-0 flex-1 wrap-anywhere">
                <b class="block font-semibold">{{ name(change) }}</b>
                <small class="block text-[0.875rem] text-ink-2">{{ date(change.at) }}</small>
              </p>
              @if (scoreOf(change); as score) {
                <b class="score text-[1.625rem] text-primary-text">{{ score }}</b>
              }
            </li>
          }
        </ul>
        <button
          type="button"
          class="btn btn-primary"
          [disabled]="!connection.online() || sync.sending()"
          (click)="send()"
        >
          {{
            !connection.online()
              ? 'Se envían al recuperar la conexión'
              : sync.sending()
                ? 'Sincronizando…'
                : 'Sincronizar ahora'
          }}
        </button>
      } @else {
        <p>
          {{
            sync.conflicts().length || sync.rejected().length
              ? 'Lo de arriba espera que decidas.'
              : 'No queda nada por enviar.'
          }}
        </p>
      }
    </section>
    <section class="glass box">
      <h2 class="title-2">Disponibles sin conexión</h2>
      @if (saved.records().length) {
        <ul class="mt-3.5">
          @for (record of saved.records(); track record.id) {
            <li
              class="flex flex-wrap items-center gap-x-3 border-t border-line py-2.5 first:border-0"
            >
              <a
                class="row-link flex flex-[1_1_14rem] items-center gap-3.5 rounded-base"
                [routerLink]="['/release', record.id]"
              >
                <app-cover class="w-13" [url]="saved.cover(record.id)" />
                <span class="min-w-0 flex-1 wrap-anywhere">
                  <b class="block font-semibold">{{ record.title }}</b>
                  <span class="block text-[0.875rem] text-ink-2">{{ record.artists }}</span>
                  <span class="block text-[0.875rem] text-ink-2"
                    >Descargado: {{ date(record.date) }}, {{ size(record.bytes) }}</span
                  >
                </span>
              </a>
              <button
                type="button"
                class="btn ml-auto"
                [attr.aria-label]="'Quitar “' + record.title + '” de guardados'"
                (click)="remove(record)"
              >
                Quitar
              </button>
            </li>
          }
        </ul>
      } @else if (saved.loaded()) {
        <p class="mt-3.5">
          No hay discos guardados en este dispositivo. Podés guardarlos desde su portada.
        </p>
      }
    </section>
  </div>`,
})
export class SavedPage {
  protected readonly sync = inject(Sync);
  protected readonly saved = inject(Saved);
  protected readonly connection = inject(Connection);
  protected readonly db = inject(LocalDb);
  readonly #toasts = inject(Toasts);
  readonly #confirm = inject(Confirm);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('title');

  protected readonly name = nameOf;
  protected readonly date = (date: string) => formatRecent(date);
  protected readonly size = sizeText;
  protected readonly scoreOf = ({ kind, score }: QueuedChange) =>
    kind === 'release' || score === null ? '' : formatScore(score);
  protected readonly pendingTitle = computed(() => {
    const { length } = this.sync.waiting();
    if (length) return pluralize(length, 'cambio pendiente', 'cambios pendientes');
    return this.sync.changes().length ? 'Lo demás está sincronizado' : 'Todo sincronizado';
  });
  protected readonly rejectedTitle = computed(() =>
    pluralize(this.sync.rejected().length, 'cambio no se aceptó', 'cambios no se aceptaron'),
  );

  protected async send(): Promise<void> {
    await this.sync.send();
    const { length } = this.sync.waiting();
    if (!length) this.#toasts.show('Todo sincronizado');
    else this.#toasts.show('No pudimos enviar todo. Lo volvemos a intentar en un rato');
    this.#focus();
  }

  protected async remove(record: SavedRecord): Promise<void> {
    const undo = await this.saved.remove(record);
    this.#toasts.show(`Quitaste “${record.title}” de guardados`, () => void undo());
    this.#focus();
  }

  protected async discard(change: QueuedChange): Promise<void> {
    const sure = await this.#confirm.ask({
      heading: '¿Descartar el cambio?',
      text: [`Se pierde lo que escribiste en ${calledOf(change)} desde este dispositivo.`],
      action: 'Descartar',
      danger: true,
    });
    if (!sure) return;
    await this.sync.discard(change);
    this.#focus();
  }

  /** The button that was pressed is not there any more. */
  #focus(): void {
    this.heading().nativeElement.focus({ preventScroll: true });
  }
}
