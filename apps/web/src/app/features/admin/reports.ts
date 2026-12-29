import { HttpClient } from '@angular/common/http';
import {
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import type { AdminReports, ReportKind, ResolveReport } from '@vynlist/shared';
import { firstValueFrom } from 'rxjs';
import { KeptLists } from '../../core/kept-lists';
import { Notices } from '../../core/notices';
import { messageOf } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { LoadMore } from '../../shared/load-more';
import { LoadError } from '../../shared/notices';
import { Paged } from '../../shared/paged';
import { SkeletonRows } from '../../shared/skeleton';
import { Toasts } from '../../shared/toasts';
import { AdminNav } from './admin-nav';
import { ReportCase } from './report-case';

const DONE = {
  hide: 'Contenido oculto. El motivo quedó registrado',
  dismiss: 'Denuncia desestimada',
  restore: 'El contenido se ve de nuevo',
};

@Component({
  selector: 'app-reports',
  imports: [AdminNav, Icon, LoadError, LoadMore, ReportCase, SkeletonRows],
  template: `<div class="page">
    <h1 #heading class="title-1 outline-none" tabindex="-1">Denuncias</h1>
    <app-admin-nav />
    <div class="flex flex-wrap items-end justify-between gap-4">
      <div class="flex flex-wrap gap-2" role="group" aria-label="Estado">
        <button
          type="button"
          class="btn chip"
          [attr.aria-pressed]="status() === 'open'"
          (click)="show('open', kind())"
        >
          Abiertas{{ counts() ? ' (' + counts()!.open + ')' : '' }}
        </button>
        <button
          type="button"
          class="btn chip"
          [attr.aria-pressed]="status() === 'resolved'"
          (click)="show('resolved', kind())"
        >
          Resueltas{{ counts() ? ' (' + counts()!.resolved + ')' : '' }}
        </button>
      </div>
      <div class="grid gap-1.5">
        <label class="font-semibold" for="report-kind">Tipo</label>
        <select
          #select
          id="report-kind"
          class="input"
          (change)="show(status(), $any(select.value))"
        >
          <option value="">Todos</option>
          <option value="review">Reseña</option>
          <option value="comment">Comentario</option>
          <option value="profile">Perfil</option>
        </select>
      </div>
    </div>
    @for (report of reports(); track report.id) {
      <app-report-case [report]="report" [resolve]="resolve" (failed)="explain($event)" />
    }
    @if (list.loading()) {
      <app-skeleton-rows [count]="3" />
    } @else if (list.failed()) {
      <app-load-error
        heading="No pudimos cargar las denuncias"
        (retry)="load(list.appending() ? (next() ?? 0) : 0)"
      />
    } @else if (next(); as offset) {
      <app-load-more (reached)="load(offset)" />
    } @else if (!reports().length) {
      <div class="empty">
        <app-icon class="text-success" name="done" [size]="32" />
        <h2 class="title-2">
          {{
            status() === 'open' ? 'No hay denuncias por revisar' : 'Todavía no resolviste ninguna'
          }}
        </h2>
        <p>
          {{
            kind()
              ? 'Probá con todos los tipos.'
              : 'Las nuevas aparecen acá con su motivo y su comentario.'
          }}
        </p>
      </div>
    }
  </div>`,
})
export class Reports {
  protected readonly status = signal<'open' | 'resolved'>('open');
  protected readonly kind = signal<ReportKind | ''>('');
  protected readonly list = new Paged<AdminReports>();
  protected readonly counts = computed(() => this.list.last()?.counts);
  protected readonly next = computed(() => this.list.last()?.nextOffset ?? null);
  /** One that changes page while the list grows does not show twice. */
  protected readonly reports = computed(() => [
    ...new Map(
      this.list.pages().flatMap((page) => page.reports.map((report) => [report.id, report])),
    ).values(),
  ]);
  readonly #http = inject(HttpClient);
  readonly #lists = inject(KeptLists);
  readonly #notices = inject(Notices);
  readonly #toasts = inject(Toasts);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');

  constructor() {
    this.load();
    inject(DestroyRef).onDestroy(() => this.list.stop());
  }

  protected show(status: 'open' | 'resolved', kind: ReportKind | ''): void {
    this.status.set(status);
    this.kind.set(kind);
    this.load();
  }

  protected load(offset = 0): void {
    const kind = this.kind();
    this.list.load(
      this.#http.get<AdminReports>('/api/admin/reports', {
        params: { status: this.status(), ...(kind && { kind }), offset },
      }),
      offset > 0,
    );
  }

  /** Hiding one also resolves the others about the same thing, so the list starts again. */
  protected readonly resolve = async (id: string, change: ResolveReport): Promise<void> => {
    await firstValueFrom(this.#http.patch(`/api/admin/reports/${id}`, change));
    this.#toasts.show(DONE[change.action]);
    this.#lists.clear();
    this.#notices.refresh();
    this.load();
    this.heading().nativeElement.focus();
  };

  protected explain(error: unknown): void {
    this.#toasts.show(messageOf(error));
  }
}
