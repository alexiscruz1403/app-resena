import { HttpClient, httpResource } from '@angular/common/http';
import {
  Component,
  computed,
  effect,
  type ElementRef,
  inject,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { COMMENT_MAX, type HiddenContent, type HiddenList } from '@vynlist/shared';
import { firstValueFrom } from 'rxjs';
import { Notices } from '../../core/notices';
import { Session } from '../../core/session';
import { Confirm } from '../../shared/confirm';
import { CONTACT_EMAIL } from '../../shared/contact';
import { Dialog } from '../../shared/dialog';
import { Field, FormError } from '../../shared/field';
import { filled, messageOf, send } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { LoadError } from '../../shared/notices';
import { SkeletonRows } from '../../shared/skeleton';
import { formatDate } from '../../shared/text';
import { Toasts } from '../../shared/toasts';

const EFFECT: Record<HiddenContent['kind'], string> = {
  review: 'Nadie más la ve. Tu puntaje sigue contando en el promedio, sin tu nombre.',
  comment: 'Nadie más lo ve. La reseña y los demás comentarios siguen igual.',
  profile:
    'Nadie más lo ve, tampoco tus seguidores, y tus reseñas no aparecen en el feed. Podés seguir usando la app.',
};

/** What the administration hid of who is looking: what, why and what to do (OCU-3 to OCU-5). */
@Component({
  selector: 'app-hidden',
  imports: [
    Dialog,
    Field,
    FormError,
    FormField,
    FormRoot,
    Icon,
    LoadError,
    RouterLink,
    SkeletonRows,
  ],
  template: `<div class="page">
      <h1 #heading class="title-1 outline-none" tabindex="-1">Contenido oculto</h1>
      @if (hidden.hasValue()) {
        @let items = hidden.value().items;
        @if (items.length) {
          <p>
            {{
              items.length === 1
                ? 'La administración ocultó esto. Solo vos lo ves.'
                : 'La administración ocultó estas publicaciones. Solo vos las ves.'
            }}
          </p>
          @for (item of items; track item.kind + item.id) {
            <article class="panel">
              <header>
                <h2 class="title-2 wrap-anywhere">{{ titleOf(item) }}</h2>
                <small class="text-[0.875rem] text-ink-2"
                  >{{ item.kind === 'review' ? 'Oculta' : 'Oculto' }} desde el
                  {{ date(item.hiddenAt) }}</small
                >
              </header>
              <div class="w-full rounded-base bg-warning px-4 py-3 text-on-warning">
                <h3 class="font-bold">Motivo</h3>
                <p class="wrap-anywhere">{{ item.reason }}</p>
              </div>
              @if (item.text) {
                <blockquote class="max-w-[65ch] whitespace-pre-line wrap-anywhere">
                  {{ item.text }}
                </blockquote>
              }
              <p class="text-[0.875rem] text-ink-2">
                {{ effects[item.kind] }} Si {{ item.kind === 'review' ? 'la' : 'lo' }} editás, sigue
                sin mostrarse hasta que la administración
                {{ item.kind === 'review' ? 'la' : 'lo' }} revise.
              </p>
              <div class="flex flex-wrap gap-2.5">
                @switch (item.kind) {
                  @case ('review') {
                    <a class="btn" [routerLink]="['/review', item.id]"
                      ><app-icon name="edit" [size]="18" />Editar o borrar</a
                    >
                  }
                  @case ('comment') {
                    <button type="button" class="btn" (click)="edit(item)">
                      <app-icon name="edit" [size]="18" />Editar comentario
                    </button>
                    <button type="button" class="btn" [disabled]="busy()" (click)="remove(item)">
                      <app-icon name="trash" [size]="18" />Borrar comentario
                    </button>
                  }
                  @case ('profile') {
                    <a class="btn" routerLink="/profile/edit"
                      ><app-icon name="edit" [size]="18" />Editar perfil</a
                    >
                  }
                }
              </div>
            </article>
          }
          <section class="grid justify-items-start gap-3">
            <h2 class="title-2">¿No estás de acuerdo?</h2>
            <p>Escribile a la administración. Puede revisar la decisión y volver a mostrarlo.</p>
            <a class="btn" [href]="'mailto:' + contact">Escribir a la administración</a>
            <p class="text-[0.875rem] text-ink-2 wrap-anywhere">{{ contact }}</p>
          </section>
        } @else {
          <div class="empty">
            <app-icon class="text-success" name="done" [size]="32" />
            <h2 class="title-2">No tenés nada oculto</h2>
            <p>Si la administración oculta algo tuyo, vas a ver acá qué fue y por qué.</p>
            <a class="btn btn-primary" [routerLink]="['/profile', me()?.username]"
              >Volver a tu perfil</a
            >
          </div>
        }
      } @else if (hidden.isLoading()) {
        <app-skeleton-rows [count]="2" />
      } @else {
        <app-load-error heading="No pudimos cargar el contenido oculto" (retry)="hidden.reload()" />
      }
    </div>

    <app-dialog #dialog heading="Editar el comentario">
      <form class="grid gap-4" [formRoot]="form" (submit)="save()">
        <app-field label="Texto" [rows]="4" [limit]="max" [formField]="form.body" />
        <app-form-error [form]="form" />
        <div class="flex flex-wrap justify-end gap-2.5">
          <button type="button" class="btn" (click)="dialog.close()">Cancelar</button>
          <button class="btn btn-primary" [disabled]="form().submitting()">Guardar</button>
        </div>
      </form>
    </app-dialog>`,
})
export class Hidden {
  protected readonly hidden = httpResource<HiddenList>(() => '/api/me/hidden');
  protected readonly me = inject(Session).me;
  protected readonly contact = CONTACT_EMAIL;
  protected readonly effects = EFFECT;
  protected readonly date = formatDate;
  protected readonly max = COMMENT_MAX;
  protected readonly busy = signal(false);
  protected readonly form = form(signal({ body: '' }), (path) =>
    filled(path.body, 'Escribí tu comentario.'),
  );
  readonly #editing = signal<HiddenContent | null>(null);
  readonly #http = inject(HttpClient);
  readonly #confirm = inject(Confirm);
  readonly #toasts = inject(Toasts);
  private readonly dialog = viewChild.required(Dialog);
  private readonly heading = viewChild.required<ElementRef<HTMLElement>>('heading');

  constructor() {
    const notices = inject(Notices);
    const shown = computed(() => this.hidden.hasValue());
    effect(() => {
      if (!shown()) return;
      untracked(() =>
        this.#http
          .put('/api/me/hidden/seen', null)
          .subscribe({ next: () => notices.refresh(), error: () => undefined }),
      );
    });
  }

  protected titleOf({ kind, review }: HiddenContent): string {
    if (kind === 'profile') return 'Tu perfil';
    const about = review?.title ? ` “${review.title}”` : '';
    if (kind === 'review') return about ? `Tu reseña de${about}` : 'Tu reseña';
    return review
      ? `Tu comentario en la reseña de ${review.author}${about && ` sobre${about}`}`
      : 'Tu comentario';
  }

  protected edit(item: HiddenContent): void {
    this.#editing.set(item);
    this.form().reset({ body: item.text ?? '' });
    this.dialog().open();
  }

  protected async save(): Promise<void> {
    const done = await send(this.form, () =>
      firstValueFrom(this.#http.patch(`/api/comments/${this.#editing()!.id}`, this.form().value())),
    );
    if (!done) return;
    this.dialog().close();
    this.#toasts.show('Guardado. Falta que la administración lo revise');
    this.hidden.reload();
  }

  protected async remove({ id }: HiddenContent): Promise<void> {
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
      this.#toasts.show('Comentario borrado');
      this.hidden.reload();
      this.heading().nativeElement.focus();
    } catch (error) {
      this.#toasts.show(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }
}
