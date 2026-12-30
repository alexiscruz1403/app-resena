import { HttpClient } from '@angular/common/http';
import { Component, computed, inject, input, output, signal } from '@angular/core';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { type Comment, COMMENT_MAX, type ReviewPage } from '@vinlist/shared';
import { firstValueFrom } from 'rxjs';
import { Reporting } from '../../core/reporting';
import { Avatar } from '../../shared/avatar';
import { Confirm } from '../../shared/confirm';
import { Field, FormError } from '../../shared/field';
import { filled, messageOf, send } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { formatShortDateTime, pluralize } from '../../shared/text';
import { Toasts } from '../../shared/toasts';
import { OnlyYou } from './only-you';

@Component({
  selector: 'app-comments',
  imports: [Avatar, Field, FormError, FormField, FormRoot, Icon, OnlyYou, RouterLink],
  template: `<section class="grid gap-4" aria-labelledby="comments">
    <h2 #heading id="comments" class="title-2 outline-none" tabindex="-1">{{ title() }}</h2>
    <ul class="border-t border-line empty:hidden">
      @for (comment of review().comments; track comment.id) {
        <li class="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3 border-b border-line py-3.5">
          <app-avatar
            class="size-10"
            [name]="comment.author.name"
            [username]="comment.author.username"
            [photo]="comment.author.photo"
          />
          <div class="min-w-0">
            <a
              class="font-semibold wrap-anywhere hover:underline"
              [routerLink]="['/profile', comment.author.username]"
              >{{ comment.author.name }}</a
            >
            <small class="block text-[0.875rem] text-ink-2 wrap-anywhere"
              >&#64;{{ comment.author.username }},
              <time [attr.datetime]="comment.createdAt">{{ date(comment.createdAt) }}</time>{{
                comment.edited ? ', editado' : ''
              }}</small
            >
            @if (editing() !== comment.id) {
              <p class="mt-1.5 whitespace-pre-line wrap-anywhere">{{ comment.body }}</p>
            }
            @if (comment.hidden) {
              <app-only-you class="mt-2" text="Comentario oculto. Solo vos lo ves" />
            }
          </div>
          <div class="-mr-2 flex">
            @if (!comment.isMine) {
              <button
                type="button"
                class="icon-btn"
                [attr.aria-label]="'Denunciar el comentario de ' + comment.author.name"
                (click)="
                  reporting.target.set({
                    kind: 'comment',
                    id: comment.id,
                    name: comment.author.name,
                  })
                "
              >
                <app-icon name="report" [size]="18" />
              </button>
            } @else if (editing() !== comment.id) {
              <button
                type="button"
                class="icon-btn"
                aria-label="Editar tu comentario"
                (click)="edit(comment)"
              >
                <app-icon name="edit" [size]="18" />
              </button>
              <button
                type="button"
                class="icon-btn"
                aria-label="Borrar tu comentario"
                [disabled]="busy()"
                (click)="remove(comment, heading)"
              >
                <app-icon name="trash" [size]="18" />
              </button>
            }
          </div>
          @if (editing() === comment.id) {
            <form
              class="col-span-full mt-3 grid gap-3"
              [formRoot]="edited"
              (submit)="saveEdit(comment, heading)"
            >
              <app-field
                label="Editar tu comentario"
                [rows]="3"
                [limit]="max"
                [formField]="edited.body"
              />
              <app-form-error [form]="edited" />
              <div class="flex flex-wrap gap-2.5">
                <button class="btn btn-primary" [disabled]="edited().submitting()">Guardar</button>
                <button type="button" class="btn" (click)="editing.set(null)">Cancelar</button>
              </div>
            </form>
          }
        </li>
      }
    </ul>
    @if (!review().hidden) {
      <form class="grid justify-items-start gap-3" [formRoot]="created" (submit)="create()">
        <app-field label="Tu comentario" [rows]="2" [limit]="max" [formField]="created.body" />
        <app-form-error class="w-full" [form]="created" />
        <button class="btn btn-primary" [disabled]="created().submitting()">
          {{ created().submitting() ? 'Enviando…' : 'Comentar' }}
        </button>
      </form>
    }
  </section>`,
})
export class Comments {
  readonly review = input.required<ReviewPage>();
  readonly changed = output<Comment[]>();

  protected readonly max = COMMENT_MAX;
  protected readonly date = formatShortDateTime;
  protected readonly reporting = inject(Reporting);
  protected readonly editing = signal<string | null>(null);
  protected readonly busy = signal(false);
  readonly #http = inject(HttpClient);
  readonly #toasts = inject(Toasts);
  readonly #confirm = inject(Confirm);

  protected readonly title = computed(() => {
    const count = this.review().commentCount;
    return count ? pluralize(count, 'comentario', 'comentarios') : 'Comentarios';
  });
  protected readonly created = form(signal({ body: '' }), (path) =>
    filled(path.body, 'Escribí tu comentario.'),
  );
  protected readonly edited = form(signal({ body: '' }), (path) =>
    filled(path.body, 'Escribí tu comentario.'),
  );

  protected async create(): Promise<void> {
    const { id } = this.review();
    const done = await send(this.created, async () => {
      const comment = await firstValueFrom(
        this.#http.post<Comment>(`/api/reviews/${id}/comments`, this.created().value()),
      );
      this.changed.emit([...this.review().comments, comment]);
    });
    if (!done) return;
    this.created().reset({ body: '' });
    this.#toasts.show('Comentario publicado');
  }

  protected edit({ id, body }: Comment): void {
    this.edited().reset({ body });
    this.editing.set(id);
  }

  protected async saveEdit({ id }: Comment, heading: HTMLElement): Promise<void> {
    const done = await send(this.edited, async () => {
      const comment = await firstValueFrom(
        this.#http.patch<Comment>(`/api/comments/${id}`, this.edited().value()),
      );
      this.changed.emit(this.review().comments.map((other) => (other.id === id ? comment : other)));
    });
    if (!done) return;
    this.editing.set(null);
    heading.focus({ preventScroll: true });
  }

  protected async remove({ id }: Comment, heading: HTMLElement): Promise<void> {
    const sure = await this.#confirm.ask({
      heading: '¿Borrar el comentario?',
      text: ['No se puede deshacer.'],
      action: 'Borrar',
      danger: true,
    });
    if (!sure) return;
    this.busy.set(true);
    try {
      await firstValueFrom(this.#http.delete(`/api/comments/${id}`));
      this.changed.emit(this.review().comments.filter((comment) => comment.id !== id));
      this.#toasts.show('Comentario borrado');
      heading.focus({ preventScroll: true });
    } catch (error) {
      this.#toasts.show(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }
}
