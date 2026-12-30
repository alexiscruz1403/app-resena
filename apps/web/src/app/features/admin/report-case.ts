import { Component, computed, input, output, signal } from '@angular/core';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import { type AdminReport, formatScore, RESOLUTION_MAX, type ResolveReport } from '@vinlist/shared';
import { Avatar } from '../../shared/avatar';
import { Field, FormError } from '../../shared/field';
import { filled, send } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { formatDateTime } from '../../shared/text';
import { REASON_NAME } from '../reports/report-names';

const KIND = {
  review: { title: 'Reseña', what: 'la reseña', hide: 'Ocultar reseña' },
  comment: { title: 'Comentario', what: 'el comentario', hide: 'Ocultar comentario' },
  profile: { title: 'Perfil', what: 'el perfil', hide: 'Ocultar perfil' },
};

/** A report, with what was reported as it is now (ADM-4). */
@Component({
  selector: 'app-report-case',
  imports: [Avatar, Field, FormError, FormField, FormRoot, Icon],
  template: `@let r = report();
    <article class="panel">
      <header class="flex items-center gap-3">
        <app-avatar
          class="size-11"
          [name]="r.author.name"
          [username]="r.author.username"
          [photo]="r.author.photo"
        />
        <div class="min-w-0 wrap-anywhere">
          <h2 class="title-2">{{ kind().title }} de {{ r.author.name }}</h2>
          <small class="block text-[0.875rem] text-ink-2"
            >&#64;{{ r.author.username }}. {{ place() }}</small
          >
        </div>
      </header>
      <blockquote class="max-w-[65ch] whitespace-pre-line wrap-anywhere">
        {{ r.text ?? 'Sin texto' }}
      </blockquote>
      @if (r.score !== null) {
        <p>Puntaje: {{ format(r.score) }}</p>
      }
      <dl class="grid w-full gap-x-6 gap-y-2 md:grid-cols-2">
        @for (fact of facts(); track fact.name) {
          <div>
            <dt class="text-[0.875rem] text-ink-2">{{ fact.name }}</dt>
            <dd class="whitespace-pre-line wrap-anywhere">{{ fact.value }}</dd>
          </div>
        }
      </dl>
      @if (r.status === 'open') {
        <form class="grid w-full gap-4" [formRoot]="form" (submit)="decide('hide')">
          <app-field
            label="Motivo de tu decisión"
            [hint]="r.author.name + ' lo va a ver si ocultás ' + kind().what + '.'"
            [limit]="max"
            [formField]="form.resolution"
          />
          <app-form-error [form]="form" />
          <div class="flex flex-wrap gap-2.5">
            <button class="btn btn-primary" [disabled]="form().submitting()">
              {{ kind().hide }}
            </button>
            <button
              type="button"
              class="btn"
              [disabled]="form().submitting()"
              (click)="decide('dismiss')"
            >
              Desestimar
            </button>
          </div>
        </form>
      } @else {
        <p class="flex gap-2.5">
          <app-icon class="mt-0.5" [name]="r.status === 'hidden' ? 'shield' : 'done'" />
          <span class="wrap-anywhere"
            ><b class="font-semibold">{{ r.status === 'hidden' ? 'Oculto' : 'Desestimada' }}</b
            >, {{ date(r.resolvedAt!) }}. {{ r.resolution }}</span
          >
        </p>
        @if (r.status === 'hidden') {
          <button
            type="button"
            class="btn"
            [disabled]="busy()"
            [attr.aria-label]="'Volver a mostrar ' + kind().what + ' de ' + r.author.name"
            (click)="restore()"
          >
            Volver a mostrar
          </button>
        }
      }
    </article>`,
})
export class ReportCase {
  readonly report = input.required<AdminReport>();
  /** Fails when it could not be done, to show why next to the field. */
  readonly resolve = input.required<(id: string, change: ResolveReport) => Promise<void>>();
  readonly failed = output<unknown>();

  protected readonly max = RESOLUTION_MAX;
  protected readonly format = formatScore;
  protected readonly date = formatDateTime;
  protected readonly busy = signal(false);
  protected readonly kind = computed(() => KIND[this.report().kind]);
  protected readonly form = form(signal({ resolution: '' }), (path) =>
    filled(path.resolution, 'Escribí por qué. Queda en el registro.'),
  );
  protected readonly place = computed(() => {
    const { kind, review } = this.report();
    if (!review) return 'Nombre, foto y descripción';
    const { author, title } = review;
    if (kind === 'review') return title ? `Sobre “${title}”` : '';
    return `En la reseña de ${author}${title ? ` sobre “${title}”` : ''}`;
  });
  protected readonly facts = computed(() => {
    const { reason, details, reporter, createdAt } = this.report();
    return [
      { name: 'Motivo', value: REASON_NAME[reason] },
      { name: 'Comentario', value: details ?? 'Sin comentario' },
      {
        name: 'Denunció',
        value: reporter ? `${reporter.name}, @${reporter.username}` : 'Una cuenta borrada',
      },
      { name: 'Fecha', value: formatDateTime(createdAt) },
    ];
  });

  protected async decide(action: 'hide' | 'dismiss'): Promise<void> {
    await send(this.form, () =>
      this.resolve()(this.report().id, { action, ...this.form().value() }),
    );
  }

  protected async restore(): Promise<void> {
    this.busy.set(true);
    try {
      await this.resolve()(this.report().id, { action: 'restore' });
    } catch (error) {
      this.failed.emit(error);
    } finally {
      this.busy.set(false);
    }
  }
}
