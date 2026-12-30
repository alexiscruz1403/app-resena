import { HttpClient, httpResource } from '@angular/common/http';
import { Component, computed, inject, output, signal } from '@angular/core';
import type { Duplicate, Duplicates } from '@vynlist/shared';
import { firstValueFrom } from 'rxjs';
import { Confirm } from '../../shared/confirm';
import { messageOf } from '../../shared/forms';
import { formatDuration, pluralize } from '../../shared/text';
import { Toasts } from '../../shared/toasts';

const API = '/api/admin/resources';

/** Songs that could be the same one (ADM-7). With none, there is nothing to show. */
@Component({
  selector: 'app-duplicates',
  host: { class: 'empty:hidden' },
  template: `@if (found(); as list) {
    @if (list.total) {
      <section
        class="grid gap-4 rounded-base bg-warning p-4.5 text-on-warning"
        aria-labelledby="duplicates-heading"
      >
        <h2 class="title-2 outline-none" id="duplicates-heading" tabindex="-1">
          {{ pluralize(list.total, 'posible duplicado', 'posibles duplicados') }}
        </h2>
        @for (pair of list.duplicates; track pair.keep.id + pair.remove.id) {
          <div class="grid gap-3 border-t border-current/25 pt-3.5">
            <div class="grid gap-x-6 gap-y-2 md:grid-cols-2">
              @for (song of [pair.keep, pair.remove]; track song.id) {
                <p class="min-w-0 wrap-anywhere">
                  <b class="block font-semibold">{{ song.title }}</b>
                  <small class="block text-[0.875rem]">{{ describe(song) }}</small>
                </p>
              }
            </div>
            <p>
              {{
                pair.keep.durationMs === null || pair.remove.durationMs === null
                  ? 'Mismo artista y título, pero falta la duración: escuchalas antes.'
                  : 'Mismo artista y título, y casi la misma duración.'
              }}
              Al unirlas, cada persona conserva su reseña más reciente.
            </p>
            <div class="flex flex-wrap gap-2.5">
              <button
                type="button"
                class="btn btn-primary"
                [attr.aria-label]="'Unir canciones: ' + pair.keep.title"
                [disabled]="busy()"
                (click)="merge(pair)"
              >
                Unir canciones
              </button>
              <button
                type="button"
                class="btn bg-surface text-ink"
                [attr.aria-label]="'Son distintas: ' + pair.keep.title"
                [disabled]="busy()"
                (click)="keepBoth(pair)"
              >
                Son distintas
              </button>
            </div>
          </div>
        }
        @if (list.total > list.duplicates.length) {
          <p>Al resolver estos aparecen los demás.</p>
        }
      </section>
    }
  }`,
})
export class DuplicateList {
  /** The songs of a record can have changed. */
  readonly merged = output();
  /** The section can disappear with its last pair, so the page decides where the focus goes. */
  readonly solved = output();
  readonly #http = inject(HttpClient);
  readonly #confirm = inject(Confirm);
  readonly #toasts = inject(Toasts);
  readonly #duplicates = httpResource<Duplicates>(() => `${API}/duplicates`);
  protected readonly found = computed(() =>
    this.#duplicates.hasValue() ? this.#duplicates.value() : undefined,
  );
  protected readonly busy = signal(false);
  protected readonly pluralize = pluralize;

  reload(): void {
    this.#duplicates.reload();
  }

  protected describe(song: Duplicate['keep']): string {
    return [
      song.artist,
      song.durationMs !== null && formatDuration(song.durationMs),
      song.releases.length > 0 && `en ${song.releases.join(', ')}`,
    ]
      .filter(Boolean)
      .join(', ');
  }

  protected async merge({ keep, remove }: Duplicate): Promise<void> {
    const sure = await this.#confirm.ask({
      heading: '¿Unir las dos canciones?',
      text: [`Queda una sola, “${keep.title}”, en los discos de las dos. No se puede deshacer.`],
      action: 'Unir canciones',
    });
    if (!sure) return;
    const body = { keep: keep.id, remove: remove.id };
    if (await this.#solve('merge', body, 'Canciones unidas')) this.merged.emit();
  }

  protected async keepBoth({ keep, remove }: Duplicate): Promise<void> {
    const body = { one: keep.id, other: remove.id };
    await this.#solve('distinct', body, 'Quedan como canciones distintas');
  }

  async #solve(path: string, body: object, message: string): Promise<boolean> {
    this.busy.set(true);
    try {
      await firstValueFrom(this.#http.post(`${API}/recordings/${path}`, body));
      this.#toasts.show(message);
      this.solved.emit();
      return true;
    } catch (error) {
      this.#toasts.show(messageOf(error));
      return false;
    } finally {
      // Also after a failure: maybe one of the two is not there any more.
      this.#duplicates.reload();
      this.busy.set(false);
    }
  }
}
