import { HttpClient } from '@angular/common/http';
import { Component, computed, effect, inject, signal, viewChild } from '@angular/core';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import {
  type NewReport,
  REPORT_DETAILS_MAX,
  REPORT_REASONS,
  type ReportReason,
} from '@vinlist/shared';
import { firstValueFrom } from 'rxjs';
import { Reporting } from '../../core/reporting';
import { Dialog } from '../../shared/dialog';
import { Field, FormError } from '../../shared/field';
import { rule, send } from '../../shared/forms';
import { Toasts } from '../../shared/toasts';
import { REASON_NAME } from './report-names';

const WHAT = { profile: 'el perfil', review: 'la reseña', comment: 'el comentario' };

/** Once, next to the whole app (DEN-1). */
@Component({
  selector: 'app-report-dialog',
  imports: [Dialog, Field, FormError, FormField, FormRoot],
  template: `@if (reporting.target(); as target) {
    <app-dialog [heading]="heading()" (closed)="reporting.target.set(null)">
      <form class="grid gap-4" [formRoot]="form" (submit)="report()">
        <div class="grid gap-1.5">
          <label class="font-semibold" for="report-reason">Motivo</label>
          <select
            id="report-reason"
            class="input"
            aria-describedby="report-reason-error"
            [attr.aria-invalid]="missing() ? true : null"
            [formField]="form.reason"
          >
            <option value="">Elegí un motivo</option>
            @for (reason of reasons(); track reason) {
              <option [value]="reason">{{ names[reason] }}</option>
            }
          </select>
          <p
            class="font-semibold text-error empty:hidden"
            id="report-reason-error"
            role="alert"
            [textContent]="missing()"
          ></p>
        </div>
        <app-field
          label="Comentario"
          [rows]="3"
          [limit]="max"
          [optional]="true"
          [hint]="
            'Lo lee solo la administración, con tu usuario. ' +
            target.name +
            ' no se entera de quién denunció.'
          "
          [formField]="form.details"
        />
        <app-form-error [form]="form" />
        <div class="flex flex-wrap justify-end gap-2.5">
          <button type="button" class="btn" (click)="dialog()?.close()">Cancelar</button>
          <button class="btn btn-primary" [disabled]="form().submitting()">
            {{ form().submitting() ? 'Enviando…' : 'Enviar denuncia' }}
          </button>
        </div>
      </form>
    </app-dialog>
  }`,
})
export class ReportDialog {
  protected readonly reporting = inject(Reporting);
  protected readonly names = REASON_NAME;
  protected readonly max = REPORT_DETAILS_MAX;
  protected readonly dialog = viewChild(Dialog);
  readonly #http = inject(HttpClient);
  readonly #toasts = inject(Toasts);

  protected readonly form = form(signal({ reason: '', details: '' }), (path) =>
    rule(path.reason, (reason) => !reason && 'Elegí un motivo.'),
  );
  protected readonly missing = computed(() => {
    const { touched, errors } = this.form.reason();
    return (touched() && errors()[0]?.message) || '';
  });
  protected readonly heading = computed(() => {
    const { kind, name } = this.reporting.target()!;
    return `Denunciar ${WHAT[kind]} de ${name}`;
  });
  protected readonly reasons = computed(
    (): readonly ReportReason[] => REPORT_REASONS[this.reporting.target()!.kind],
  );

  constructor() {
    effect(() => {
      const dialog = this.dialog();
      if (!dialog) return;
      this.form().reset({ reason: '', details: '' });
      dialog.open();
    });
  }

  protected async report(): Promise<void> {
    const { kind, id } = this.reporting.target()!;
    const done = await send(this.form, () =>
      firstValueFrom(
        this.#http.post('/api/reports', { kind, id, ...this.form().value() } as NewReport),
      ),
    );
    if (!done) return;
    this.dialog()?.close();
    this.#toasts.show('Denuncia enviada');
  }
}
