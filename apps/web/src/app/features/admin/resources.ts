import { HttpClient, httpResource } from '@angular/common/http';
import {
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import type {
  AdminRecording,
  AdminRecordings,
  AdminRelease,
  AdminReleaseDetail,
  AdminReleases,
  EditRelease,
  Missing,
  NewRelease,
  ReleaseKind,
} from '@vinlist/shared';
import { firstValueFrom } from 'rxjs';
import { Dialog } from '../../shared/dialog';
import { Field, FormError } from '../../shared/field';
import { filled, messageOf, rule, send } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { LoadMore } from '../../shared/load-more';
import { LoadError } from '../../shared/notices';
import { Paged } from '../../shared/paged';
import { SkeletonRows } from '../../shared/skeleton';
import { KIND_NAME, pluralize } from '../../shared/text';
import { Toasts } from '../../shared/toasts';
import { DuplicateList } from './duplicates';

interface ReleaseForm {
  title: string;
  artist: string;
  kind: ReleaseKind;
  year: string;
  genres: string;
  tracks: string;
}
const empty = (): ReleaseForm => ({
  title: '',
  artist: '',
  kind: 'album',
  year: '',
  genres: '',
  tracks: '',
});
const split = (text: string, by: RegExp) =>
  text
    .split(by)
    .map((part) => part.trim())
    .filter(Boolean);
const DEBOUNCE_MS = 350;
const LACKS: Record<Missing, string> = {
  genre: 'Sin género',
  cover: 'Sin portada',
  musicbrainz: 'Sin MusicBrainz',
};

/** Find what is incomplete, add what no source has, and join repeated songs (ADM-6, ADM-7). */
@Component({
  selector: 'app-resources',
  imports: [
    Dialog,
    DuplicateList,
    Field,
    FormError,
    FormField,
    FormRoot,
    Icon,
    LoadError,
    LoadMore,
    RouterLink,
    SkeletonRows,
  ],
  template: `<div class="page page-wide">
      <h1 #heading class="title-1 outline-none" tabindex="-1">Recursos</h1>
      <app-duplicates (merged)="load()" (solved)="heading.focus()" />
      <div class="flex flex-wrap items-end gap-3">
        <div class="grid flex-[1_1_16rem] gap-1.5">
          <label class="font-semibold" for="admin-q">Disco o artista</label>
          <input
            #search
            id="admin-q"
            type="search"
            autocomplete="off"
            maxlength="100"
            class="input"
            (input)="type(search.value)"
          />
        </div>
        <button type="button" class="btn btn-primary" (click)="add()">
          <app-icon name="plus" [size]="18" />Agregar recurso
        </button>
      </div>
      <div class="flex flex-wrap gap-2" role="group" aria-label="Filtrar por lo que falta">
        @for (filter of filters(); track filter.missing) {
          <button
            type="button"
            class="btn chip"
            [attr.aria-pressed]="missing() === filter.missing"
            (click)="show(filter.missing)"
          >
            {{ filter.name }}
          </button>
        }
      </div>
      @if (releases().length) {
        <div class="glass box">
          <table class="w-full text-left" [class.opacity-60]="list.loading() && !list.appending()">
            <caption class="sr-only">
              Discos registrados
            </caption>
            <thead>
              <tr class="border-b border-line text-[0.875rem] text-ink-2">
                <th scope="col" class="py-2 font-medium">Disco</th>
                <th scope="col" class="hidden py-2 pl-3 text-right font-medium md:table-cell">
                  Reseñas
                </th>
                <th scope="col" class="py-2 pl-3"><span class="sr-only">Editar</span></th>
              </tr>
            </thead>
            <tbody>
              @for (release of releases(); track release.id) {
                <tr class="border-b border-line last:border-0">
                  <th scope="row" class="py-2.5 font-normal">
                    <a
                      class="row-link block rounded-base"
                      [routerLink]="['/release', release.publicId]"
                    >
                      <b class="block font-semibold wrap-anywhere">{{ name(release) }}</b>
                      <small class="block text-[0.875rem] text-ink-2 wrap-anywhere">{{
                        describe(release)
                      }}</small>
                    </a>
                    @if (release.missing.length) {
                      <span class="mt-1 flex flex-wrap gap-1.5">
                        @for (missing of release.missing; track missing) {
                          <span
                            class="rounded-small bg-warning px-1.5 text-[0.875rem] text-on-warning"
                            >{{ lacks[missing] }}</span
                          >
                        }
                      </span>
                    }
                  </th>
                  <td class="hidden py-2.5 pl-3 text-right tabular-nums md:table-cell">
                    {{ release.reviews }}
                  </td>
                  <td class="py-2.5 pl-3 text-right">
                    <button
                      type="button"
                      class="btn"
                      [attr.aria-label]="'Editar ' + name(release)"
                      (click)="edit(release.id)"
                    >
                      <app-icon name="edit" [size]="18" />Editar
                    </button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
      <p class="sr-only" role="status">{{ found() }}</p>
      @if (list.loading() && (list.appending() || !list.last())) {
        <app-skeleton-rows [count]="5" />
      } @else if (list.failed()) {
        <app-load-error
          heading="No pudimos cargar los recursos"
          (retry)="load(list.appending() ? (next() ?? 0) : 0)"
        />
      } @else if (next() && !list.loading()) {
        <app-load-more (reached)="load(next()!)" />
      } @else if (!releases().length) {
        <p class="empty">
          {{
            query()
              ? 'Ningún disco coincide. Probá con otro nombre.'
              : missing()
                ? 'A ningún disco le falta esto.'
                : 'Todavía no hay discos registrados. Se suman solos cuando alguien los abre.'
          }}
        </p>
      }
    </div>

    <app-dialog #formDialog [heading]="editing() ? 'Editar recurso' : 'Agregar recurso'">
      <form class="grid gap-4" [formRoot]="form" (submit)="save()">
        @if (editing()) {
          <p class="text-[0.875rem] text-ink-2">
            Artista: {{ editing()!.artist }}. Los datos vacíos son los que no conocemos: no los
            copies de Spotify.
          </p>
        }
        <app-field label="Título" [limit]="300" [formField]="form.title" />
        @if (!editing()) {
          <app-field label="Artista" [limit]="300" [formField]="form.artist" />
        }
        <div class="grid grid-cols-2 gap-3">
          <div class="grid content-start gap-1.5">
            <label class="font-semibold" for="release-kind">Tipo</label>
            <select id="release-kind" class="input" [formField]="form.kind">
              @for (kind of kinds; track kind[0]) {
                <option [value]="kind[0]">{{ kind[1] }}</option>
              }
            </select>
          </div>
          <app-field
            label="Año"
            [numeric]="true"
            [limit]="4"
            [optional]="true"
            [formField]="form.year"
          />
        </div>
        <app-field
          label="Géneros"
          hint="Hasta tres, separados por comas."
          [optional]="true"
          [formField]="form.genres"
        />
        @if (editing(); as release) {
          <section class="grid gap-1.5">
            <h3 class="font-semibold">Canciones</h3>
            <ul class="max-h-60 overflow-y-auto border-y border-line">
              @for (track of release.tracks; track $index) {
                <li class="flex items-center justify-between gap-3 py-1">
                  <span class="min-w-0 wrap-anywhere"
                    >{{ track.position }}. {{ track.title ?? 'Sin título' }}</span
                  >
                  <button
                    type="button"
                    class="btn"
                    [attr.aria-label]="'Unir ' + (track.title ?? 'la canción') + ' con otra'"
                    (click)="chooseDuplicate(track.recordingId, track.title)"
                  >
                    Unir
                  </button>
                </li>
              }
            </ul>
          </section>
        } @else {
          <app-field
            label="Canciones"
            hint="Una por renglón, en orden."
            [rows]="5"
            [formField]="form.tracks"
          />
        }
        <app-form-error [form]="form" />
        <div class="flex flex-wrap gap-2.5">
          <button type="button" class="btn" (click)="formDialog.close()">Cancelar</button>
          <button class="btn btn-primary" [disabled]="form().submitting()">
            {{ editing() ? 'Guardar cambios' : 'Agregar recurso' }}
          </button>
        </div>
      </form>
    </app-dialog>

    <app-dialog #mergeDialog heading="Unir canciones">
      <p>
        Elegí la canción repetida. Queda una sola,
        <b class="font-semibold wrap-anywhere">“{{ kept()?.title ?? 'Sin título' }}”</b>, en los
        discos de las dos. No se puede deshacer.
      </p>
      <div class="grid gap-1.5">
        <label class="font-semibold" for="recording-q">Canción repetida</label>
        <input
          #recordingSearch
          id="recording-q"
          type="search"
          autocomplete="off"
          maxlength="100"
          class="input"
          [value]="recordingQuery()"
          (input)="typeRecording(recordingSearch.value)"
        />
      </div>
      @if (recordings.error()) {
        <p class="font-semibold text-error" role="alert">No pudimos buscar. Probá de nuevo.</p>
      } @else if (recordings.hasValue()) {
        <fieldset class="grid max-h-60 gap-1 overflow-y-auto">
          <legend class="sr-only">Resultados</legend>
          @for (recording of recordings.value().recordings; track recording.id) {
            <label class="flex min-h-11 cursor-pointer items-center gap-3">
              <input
                type="radio"
                name="duplicate"
                class="size-5 flex-none accent-primary"
                [checked]="duplicate()?.id === recording.id"
                (change)="duplicate.set(recording)"
              />
              <span class="min-w-0 wrap-anywhere"
                >{{ recording.title }}
                <small class="block text-[0.875rem] text-ink-2"
                  >{{ recording.artist }}, en {{ recording.releases.join(', ') }}</small
                ></span
              >
            </label>
          } @empty {
            <p>Ninguna canción coincide.</p>
          }
        </fieldset>
      }
      <p
        class="font-semibold text-error empty:hidden"
        role="alert"
        [textContent]="mergeError()"
      ></p>
      <div class="flex flex-wrap gap-2.5">
        <button type="button" class="btn" (click)="mergeDialog.close()">Cancelar</button>
        <button
          type="button"
          class="btn btn-primary"
          [disabled]="!duplicate() || merging()"
          (click)="merge()"
        >
          Unir canciones
        </button>
      </div>
    </app-dialog>`,
})
export class Resources {
  readonly #http = inject(HttpClient);
  readonly #toasts = inject(Toasts);
  protected readonly pluralize = pluralize;
  protected readonly kinds = Object.entries(KIND_NAME);
  protected readonly query = signal('');
  protected readonly missing = signal<Missing | ''>('');
  protected readonly lacks = LACKS;
  protected readonly list = new Paged<AdminReleases>();
  protected readonly next = computed(() => this.list.last()?.nextOffset ?? null);
  /** One that changes page while the list grows does not show twice. */
  protected readonly releases = computed(() => [
    ...new Map(
      this.list.pages().flatMap((page) => page.releases.map((release) => [release.id, release])),
    ).values(),
  ]);
  protected readonly filters = computed(() => {
    const counts = this.list.last()?.counts;
    const all: { missing: Missing | ''; name: string; count: number | undefined }[] = [
      { missing: '', name: 'Todos', count: counts?.all },
      ...(['genre', 'cover', 'musicbrainz'] as const).map((missing) => ({
        missing,
        name: LACKS[missing],
        count: counts?.[missing],
      })),
    ];
    return all.map(({ missing, name, count }) => ({
      missing,
      name: count === undefined ? name : `${name} (${count})`,
    }));
  });
  protected readonly found = computed(() => {
    if (!this.list.settled()) return '';
    const { length } = this.releases();
    return this.next()
      ? `Se muestran ${length} discos, hay más`
      : pluralize(length, 'disco', 'discos');
  });

  protected readonly editing = signal<AdminReleaseDetail | null>(null);
  protected readonly form = form(signal(empty()), (path) => {
    filled(path.title, 'Escribí el título.');
    rule(path.artist, (value) => !this.editing() && !value.trim() && 'Escribí el artista.');
    rule(path.year, (value) => !!value && !/^\d{4}$/.test(value) && 'Escribí cuatro números.');
    rule(path.genres, (value) => split(value, /,/).length > 3 && 'Dejá hasta tres géneros.');
    rule(
      path.tracks,
      (value) => !this.editing() && !value.trim() && 'Escribí al menos una canción.',
    );
  });

  protected readonly kept = signal<{ id: string; title: string | null } | null>(null);
  protected readonly duplicate = signal<AdminRecording | null>(null);
  protected readonly merging = signal(false);
  protected readonly mergeError = signal('');
  protected readonly recordingQuery = signal('');
  readonly #recordingSearch = computed(() => this.recordingQuery().trim());
  protected readonly recordings = httpResource<AdminRecordings>(() =>
    this.kept() && this.#recordingSearch()
      ? {
          url: '/api/admin/resources/recordings',
          params: { q: this.#recordingSearch(), except: this.kept()!.id },
        }
      : undefined,
  );

  private readonly duplicates = viewChild.required(DuplicateList);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');
  private readonly formDialog = viewChild.required<Dialog>('formDialog');
  private readonly mergeDialog = viewChild.required<Dialog>('mergeDialog');
  #debounce: ReturnType<typeof setTimeout> | undefined;

  protected readonly name = (release: AdminRelease) => release.title ?? 'Disco sin título propio';
  protected readonly describe = (release: AdminRelease) =>
    [release.artist, KIND_NAME[release.kind], release.year, ...release.genres]
      .filter(Boolean)
      .join(', ');

  constructor() {
    this.load();
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.#debounce);
      this.list.stop();
    });
  }

  protected load(offset = 0): void {
    const missing = this.missing();
    this.list.load(
      this.#http.get<AdminReleases>('/api/admin/resources/releases', {
        params: { q: this.query(), ...(missing && { missing }), offset },
      }),
      offset > 0,
    );
  }

  protected show(missing: Missing | ''): void {
    this.missing.set(missing);
    this.load();
  }

  protected type(value: string): void {
    clearTimeout(this.#debounce);
    this.#debounce = setTimeout(() => {
      this.query.set(value.trim());
      this.load();
    }, DEBOUNCE_MS);
  }

  protected typeRecording(value: string): void {
    this.duplicate.set(null);
    clearTimeout(this.#debounce);
    this.#debounce = setTimeout(() => this.recordingQuery.set(value), DEBOUNCE_MS);
  }

  protected add(): void {
    this.editing.set(null);
    this.form().reset(empty());
    this.formDialog().open();
  }

  protected async edit(id: string): Promise<void> {
    try {
      const release = await firstValueFrom(
        this.#http.get<AdminReleaseDetail>(`/api/admin/resources/releases/${id}`),
      );
      this.editing.set(release);
      this.form().reset({
        ...empty(),
        title: release.title ?? '',
        kind: release.kind,
        year: release.year ? String(release.year) : '',
        genres: release.genres.join(', '),
      });
      this.formDialog().open();
    } catch (error) {
      this.#toasts.show(messageOf(error));
    }
  }

  protected async save(): Promise<void> {
    const editing = this.editing();
    const done = await send(this.form, async () => {
      const { title, artist, kind, year, genres, tracks } = this.form().value();
      const common = {
        title,
        kind,
        year: year ? Number(year) : null,
        genres: split(genres, /,/),
      } satisfies EditRelease;
      const url = '/api/admin/resources/releases';
      await firstValueFrom(
        editing
          ? this.#http.patch(`${url}/${editing.id}`, common)
          : this.#http.post(url, {
              ...common,
              artist,
              tracks: split(tracks, /\n/),
            } satisfies NewRelease),
      );
    });
    if (!done) return;
    this.formDialog().close();
    this.#refresh();
    this.#toasts.show(editing ? 'Cambios guardados' : 'Recurso agregado');
  }

  protected chooseDuplicate(id: string, title: string | null): void {
    this.kept.set({ id, title });
    this.duplicate.set(null);
    this.mergeError.set('');
    this.recordingQuery.set(title ?? '');
    this.formDialog().close();
    this.mergeDialog().open();
  }

  protected async merge(): Promise<void> {
    this.merging.set(true);
    this.mergeError.set('');
    try {
      await firstValueFrom(
        this.#http.post('/api/admin/resources/recordings/merge', {
          keep: this.kept()!.id,
          remove: this.duplicate()!.id,
        }),
      );
      this.mergeDialog().close();
      this.#refresh();
      this.#toasts.show('Canciones unidas');
      this.heading().nativeElement.focus();
    } catch (error) {
      this.mergeError.set(messageOf(error));
    } finally {
      this.merging.set(false);
    }
  }

  /** What changed can also be, or stop being, a repeated song. */
  #refresh(): void {
    this.load();
    this.duplicates().reload();
  }
}
