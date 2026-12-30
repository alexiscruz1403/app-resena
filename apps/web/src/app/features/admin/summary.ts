import { httpResource } from '@angular/common/http';
import { Component, computed, linkedSignal, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { type AdminSummary, formatScore, SUMMARY_DAYS } from '@vynlist/shared';
import { LoadError } from '../../shared/notices';
import { SkeletonRows } from '../../shared/skeleton';
import { Chart, type Point } from './chart';

const DAY = new Intl.DateTimeFormat('es-AR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const formatDay = (date: string) => DAY.format(new Date(date)).replace('.', '');

type Period = (typeof SUMMARY_DAYS)[number];

/** The activity of the last days, against the ones before (ADM-1 to ADM-3). */
@Component({
  selector: 'app-summary',
  imports: [Chart, LoadError, RouterLink, SkeletonRows],
  template: `<div class="page page-wide">
    <h1 class="title-1">Resumen</h1>
    <div class="flex flex-wrap gap-2" role="group" aria-label="Período">
      @for (period of periods; track period) {
        <button
          type="button"
          class="btn chip"
          [attr.aria-pressed]="days() === period"
          (click)="days.set(period)"
        >
          {{ period }} días
        </button>
      }
    </div>
    @if (shown(); as s) {
      <div class="grid gap-9" [class.opacity-60]="summary.isLoading()">
        <dl class="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Totales del período">
          @for (figure of figures(); track figure.name) {
            <div class="glass grid content-start p-4">
              <dt class="font-medium text-ink-2">{{ figure.name }}</dt>
              <dd class="score py-1 text-[2.25rem]">
                {{ figure.value }}
                @if (figure.of) {
                  <span class="text-[1.0625rem] font-semibold">de {{ figure.of }}</span>
                }
              </dd>
              <dd class="text-[0.875rem] text-ink-2">{{ figure.change }}</dd>
            </div>
          }
          <div class="glass grid content-start p-4">
            <dt class="font-medium text-ink-2">Denuncias abiertas</dt>
            <dd class="score py-1 text-[2.25rem]">{{ s.openReports }}</dd>
            <dd class="text-[0.875rem]">
              <a class="link" routerLink="/admin/reports">{{
                s.openReports ? 'Revisarlas' : 'Ver historial'
              }}</a>
            </dd>
          </div>
        </dl>
        <div class="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-2">
          <app-chart
            class="glass box"
            heading="Reseñas nuevas"
            [description]="each()"
            [points]="reviews()"
            [unit]="REVIEWS"
          />
          <app-chart
            class="glass box"
            heading="Personas activas"
            kind="line"
            [description]="each()"
            [points]="people()"
            [unit]="PEOPLE"
          />
          <app-chart
            class="glass box"
            heading="Puntajes"
            description="Reseñas según su puntaje, sin decimales"
            axis="Puntaje"
            [everyLabel]="true"
            [points]="scores()"
            [unit]="REVIEWS"
          />
          <section class="glass box grid content-start gap-1">
            <h2 class="title-2">Géneros</h2>
            <p class="text-[0.9375rem] text-ink-2">Reseñas por género principal del disco</p>
            <ul class="mt-3.5 grid gap-1">
              @for (genre of genres(); track genre.name) {
                <li class="grid min-h-8 grid-cols-[7rem_minmax(0,1fr)_2rem] items-center gap-2.5">
                  <span class="wrap-anywhere">{{ genre.name }}</span>
                  <i
                    class="h-4 min-w-[3px] rounded-r-small bg-graphic forced-colors:border"
                    aria-hidden="true"
                    [style.width.%]="genre.width"
                  ></i>
                  <b class="text-right font-semibold tabular-nums">{{ genre.reviews }}</b>
                </li>
              } @empty {
                <li>Sin reseñas en este período.</li>
              }
            </ul>
          </section>
        </div>
        <section class="glass box grid gap-3.5">
          <h2 class="title-2" id="top-heading">Discos más reseñados</h2>
          @if (s.top.length) {
            <table class="w-full text-left" aria-labelledby="top-heading">
              <thead>
                <tr class="border-b border-line text-[0.875rem] text-ink-2">
                  <th scope="col" class="py-2 font-medium">Disco</th>
                  <th scope="col" class="py-2 pl-3 text-right font-medium">Reseñas</th>
                  <th scope="col" class="py-2 pl-3 text-right font-medium">Promedio</th>
                </tr>
              </thead>
              <tbody class="tabular-nums">
                @for (release of s.top; track release.publicId) {
                  <tr class="border-b border-line last:border-0">
                    <th scope="row" class="py-2 font-normal">
                      <a
                        class="row-link block rounded-base"
                        [routerLink]="['/release', release.publicId]"
                      >
                        <b class="block font-semibold wrap-anywhere">{{
                          release.title ?? 'Disco sin título propio'
                        }}</b>
                        <small class="block text-[0.875rem] text-ink-2 wrap-anywhere">{{
                          release.artist
                        }}</small>
                      </a>
                    </th>
                    <td class="py-2 pl-3 text-right">{{ release.reviews }}</td>
                    <td class="py-2 pl-3 text-right font-semibold">
                      {{ release.average === null ? '–' : score(release.average) }}
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          } @else {
            <p>Nadie reseñó un disco en este período.</p>
          }
        </section>
        <p class="text-[0.875rem] text-ink-2">
          Cuentan reseñas y comentarios de la app. Los puntajes van sumados, sin decir de quién son,
          y no se usan búsquedas ni datos de Spotify. Se actualiza cada cinco minutos.
        </p>
      </div>
    } @else if (summary.isLoading()) {
      <app-skeleton-rows [count]="6" />
    }
    @if (summary.error()) {
      <app-load-error heading="No pudimos cargar el resumen" (retry)="summary.reload()" />
    }
  </div>`,
})
export class Summary {
  protected readonly REVIEWS = ['reseña', 'reseñas', 'Reseñas'] as const;
  protected readonly PEOPLE = ['persona', 'personas', 'Personas'] as const;
  protected readonly periods = SUMMARY_DAYS;
  protected readonly score = formatScore;
  protected readonly days = signal<Period>(30);
  protected readonly summary = httpResource<AdminSummary>(() => ({
    url: '/api/admin/summary',
    params: { days: this.days() },
  }));
  /** The period before stays until the new one arrives, so the page does not jump. */
  protected readonly shown = linkedSignal<AdminSummary | undefined, AdminSummary | undefined>({
    source: () => (this.summary.hasValue() ? this.summary.value() : undefined),
    computation: (now, before) => now ?? (this.summary.error() ? undefined : before?.value),
  });

  protected readonly figures = computed(() => {
    const s = this.shown();
    if (!s) return [];
    const figure = (name: string, { now, before }: AdminSummary['reviews'], of?: number) => {
      const change = now - before;
      return {
        name,
        value: now,
        of,
        change:
          change === 0
            ? `Igual que en los ${s.days} días previos`
            : `${Math.abs(change)} ${change > 0 ? 'más' : 'menos'} que en los ${s.days} días previos`,
      };
    };
    return [
      figure('Reseñas nuevas', s.reviews),
      figure('Comentarios', s.comments),
      figure('Personas activas', s.people, s.accounts),
    ];
  });

  protected readonly each = computed(() => {
    const [first] = this.shown()?.activity.slice(-1) ?? [];
    return first && first.from !== first.to ? 'Por semana' : 'Por día';
  });
  protected readonly reviews = computed(() => this.#series('reviews'));
  protected readonly people = computed(() => this.#series('people'));
  #series(key: 'reviews' | 'people'): Point[] {
    return (this.shown()?.activity ?? []).map(({ from, to, ...values }) => ({
      label: formatDay(from),
      name: from === to ? formatDay(from) : `${formatDay(from)} al ${formatDay(to)}`,
      value: values[key],
    }));
  }

  protected readonly scores = computed((): Point[] =>
    (this.shown()?.scores ?? []).map((value, n) => ({
      label: String(n + 1),
      name: n === 9 ? '10.0' : `${n + 1}.0 a ${n + 1}.9`,
      value,
    })),
  );
  protected readonly genres = computed(() => {
    const genres = this.shown()?.genres ?? [];
    const most = genres[0]?.reviews ?? 1;
    return genres.map(({ name, reviews }) => ({
      name: name ?? 'Sin género',
      reviews,
      width: (reviews / most) * 100,
    }));
  });
}
