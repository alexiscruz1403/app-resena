import { Component, computed, inject, input, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import type { Release } from '@vynlist/shared';
import { Connection } from '../../core/connection';
import { Install } from '../../core/install';
import { Saved } from '../../core/saved';
import { Dialog } from '../../shared/dialog';
import { Icon } from '../../shared/icon';
import { Toasts } from '../../shared/toasts';

/** Keeps a record in the device, from its page (OFF-2). */
@Component({
  selector: 'app-save-button',
  imports: [Dialog, Icon],
  host: { class: 'grid justify-items-start gap-1.5' },
  template: `<button
      type="button"
      class="btn bg-highlight text-on-violet"
      [attr.aria-pressed]="!!record()"
      [attr.aria-describedby]="reason() ? 'save-reason' : null"
      [disabled]="busy() || !!reason()"
      (click)="press()"
    >
      <app-icon [name]="record() ? 'done' : 'save'" [size]="18" />{{
        busy() ? 'Guardando…' : record() ? 'Guardado sin conexión' : 'Guardar sin conexión'
      }}
    </button>
    @if (reason(); as text) {
      <small id="save-reason" class="text-[0.875rem] text-muted">{{ text }}</small>
    }
    <app-dialog heading="Instalá la app antes de guardar">
      <p>
        En una pestaña, el navegador puede borrar tus descargas si pasás varios días sin entrar. Con
        la app instalada se conservan.
      </p>
      <div class="flex flex-wrap justify-end gap-2.5">
        <button type="button" class="btn" (click)="close(); save()">Guardar igual</button>
        <button type="button" class="btn btn-primary" (click)="close(); how()">
          Ver cómo instalarla
        </button>
      </div>
    </app-dialog>`,
})
export class SaveButton {
  readonly id = input.required<string>();
  readonly release = input.required<Release>();
  readonly #saved = inject(Saved);
  readonly #install = inject(Install);
  readonly #connection = inject(Connection);
  readonly #router = inject(Router);
  readonly #toasts = inject(Toasts);
  private readonly dialog = viewChild.required(Dialog);

  protected readonly record = computed(() => this.#saved.find(this.id()));
  protected readonly busy = computed(() => this.#saved.busy(this.id()));
  /** Why it can not be saved. */
  protected readonly reason = computed(() => {
    if (this.record() || this.busy()) return '';
    if (!this.release().savable) {
      return 'Todavía no se puede guardar: faltan sus datos en MusicBrainz';
    }
    return this.#connection.online() ? '' : 'Para guardarlo hace falta conexión';
  });

  protected press(): void {
    const record = this.record();
    if (record) {
      void this.#saved.remove(record).then((undo) => {
        this.#toasts.show('Quitado de guardados', () => void undo());
      });
    } else if (this.#install.shouldOffer() && !this.#saved.records().length) {
      this.dialog().open();
    } else void this.save();
  }

  protected close(): void {
    this.#install.offered();
    this.dialog().close();
  }

  protected how(): void {
    void this.#router.navigate(['/install']);
  }

  protected async save(): Promise<void> {
    if (await this.#saved.save(this.id())) this.#toasts.show('Guardado para usar sin conexión');
  }
}
