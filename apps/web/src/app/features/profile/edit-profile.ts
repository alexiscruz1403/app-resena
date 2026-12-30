import { HttpClient } from '@angular/common/http';
import {
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
  untracked,
  effect,
} from '@angular/core';
import { form, FormField, FormRoot } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { BIO_MAX, type Me, NAME_MAX, PHOTO_MAX_BYTES, PHOTO_TYPES } from '@vinlist/shared';
import { firstValueFrom } from 'rxjs';
import { Connection } from '../../core/connection';
import { Session } from '../../core/session';
import { Avatar } from '../../shared/avatar';
import { Field, FormError } from '../../shared/field';
import { filled, messageOf, send } from '../../shared/forms';
import { Icon } from '../../shared/icon';
import { OfflineNotice } from '../../shared/notices';
import { Toasts } from '../../shared/toasts';
import { ProfileDraft } from './profile-draft';

@Component({
  selector: 'app-edit-profile',
  imports: [Avatar, Field, FormError, FormField, FormRoot, Icon, OfflineNotice, RouterLink],
  template: `<div class="page">
    <h1 class="title-1">Editar perfil</h1>
    @if (!connection.online()) {
      <app-offline-notice
        detail="Podés escribir los cambios, pero se guardan recién cuando vuelva."
      />
    }
    @if (me(); as user) {
      <form class="glass box grid max-w-[38rem] gap-7" [formRoot]="form" (submit)="save()">
        <fieldset>
          <legend class="mb-2.5 font-semibold">Foto</legend>
          <div class="flex items-center gap-4.5">
            <app-avatar
              class="size-22 text-[2rem]"
              [name]="form().value().name || user.name"
              [username]="user.username"
              [photo]="photo()"
            />
            <div class="grid flex-1 gap-2">
              <div class="flex flex-wrap gap-2">
                <label
                  class="btn has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary"
                >
                  <app-icon name="camera" [size]="18" />
                  {{ photo() ? 'Cambiar foto' : 'Subir foto' }}
                  <input
                    #file
                    class="sr-only"
                    type="file"
                    aria-describedby="photo-hint photo-error"
                    [accept]="types"
                    (change)="choose(file)"
                  />
                </label>
                @if (photo()) {
                  <button type="button" class="btn" (click)="removePhoto(); file.focus()">
                    Quitar foto
                  </button>
                }
              </div>
              <small class="text-[0.875rem] text-ink-2" id="photo-hint"
                >JPG, PNG o WebP, hasta 5 MB. Se recorta al centro.</small
              >
              <p
                class="font-semibold text-error empty:hidden"
                id="photo-error"
                role="alert"
                [textContent]="photoError()"
              ></p>
            </div>
          </div>
        </fieldset>
        <app-field
          label="Nombre"
          autocomplete="nickname"
          [limit]="nameMax"
          [formField]="form.name"
        />
        <div class="grid gap-1.5">
          <b class="font-semibold">Usuario</b>
          <p>&#64;{{ user.username }}</p>
          <small class="text-[0.875rem] text-ink-2"
            >Lo elegiste al registrarte y no se puede cambiar.</small
          >
        </div>
        <app-field
          label="Descripción"
          [rows]="3"
          [limit]="bioMax"
          [optional]="true"
          [hint]="form().value().bio.length + ' de ' + bioMax + ' caracteres'"
          [formField]="form.bio"
        />
        <p class="text-[0.875rem] text-ink-2">
          Tu foto y tu nombre los ve cualquier usuario de la app.
          {{
            user.isPublic
              ? 'Como tu perfil es público, la descripción también.'
              : 'Como tu perfil es privado, la descripción la ven solo tus seguidores.'
          }}
          <a class="underline underline-offset-4" routerLink="/account">Cambiar la privacidad</a>
        </p>
        <app-form-error [form]="form" />
        <div class="flex flex-wrap gap-2.5">
          <button class="btn btn-primary" [disabled]="form().submitting()">
            {{ form().submitting() ? 'Guardando…' : 'Guardar cambios' }}
          </button>
          <button type="button" class="btn" [disabled]="form().submitting()" (click)="cancel()">
            Cancelar
          </button>
        </div>
      </form>
    }
  </div>`,
})
export class EditProfile {
  readonly #http = inject(HttpClient);
  readonly #router = inject(Router);
  readonly #toasts = inject(Toasts);
  readonly #session = inject(Session);
  readonly #draft = inject(ProfileDraft);
  protected readonly connection = inject(Connection);
  protected readonly me = this.#session.me;
  protected readonly nameMax = NAME_MAX;
  protected readonly bioMax = BIO_MAX;
  protected readonly types = PHOTO_TYPES.join(',');
  protected readonly photoError = signal('');

  protected readonly photo = computed(() => {
    const { photo } = this.#draft.value();
    return photo === undefined ? (this.me()?.photo ?? null) : (photo?.preview ?? null);
  });
  readonly #model = linkedSignal(() => {
    const { name, bio } = this.#draft.value();
    return { name, bio };
  });
  protected readonly form = form(this.#model, (path) =>
    filled(path.name, 'Escribí un nombre. Es lo que ven los demás.'),
  );

  constructor() {
    effect(() => {
      const { name, bio } = this.#model();
      untracked(() => {
        const saved = this.#draft.value();
        if (saved.name !== name || saved.bio !== bio) this.#draft.update({ name, bio });
      });
    });
  }

  protected choose(input: HTMLInputElement): void {
    const file = input.files?.[0];
    // The same file can be chosen again.
    input.value = '';
    if (!file) return;
    if (!(PHOTO_TYPES as readonly string[]).includes(file.type)) {
      this.photoError.set('Ese archivo no sirve. Elegí una imagen JPG, PNG o WebP.');
    } else if (file.size > PHOTO_MAX_BYTES) {
      const size = (file.size / 1024 / 1024).toFixed(1).replace('.', ',');
      this.photoError.set(`La imagen pesa ${size} MB. El máximo es 5 MB.`);
    } else {
      this.photoError.set('');
      this.#draft.update({ photo: { file, preview: URL.createObjectURL(file) } });
    }
  }

  protected removePhoto(): void {
    this.photoError.set('');
    this.#draft.update({ photo: this.me()?.photo ? null : undefined });
  }

  protected save(): Promise<boolean> {
    return send(this.form, async () => {
      const { name, bio, photo } = this.#draft.value();
      if (photo !== undefined) {
        try {
          this.#session.set(
            await firstValueFrom(
              photo
                ? this.#http.put<Me>('/api/me/photo', photo.file, {
                    headers: { 'Content-Type': photo.file.type },
                  })
                : this.#http.delete<Me>('/api/me/photo'),
            ),
          );
        } catch (error) {
          this.photoError.set(messageOf(error));
          throw error;
        }
        // Saved already: if the rest fails, it is not sent again.
        this.#draft.update({ name, bio, photo: undefined });
      }
      const me = await firstValueFrom(this.#http.patch<Me>('/api/me', { name, bio }));
      this.#session.set(me);
      this.#draft.discard();
      await this.#router.navigate(['/profile', me.username]);
      this.#toasts.show('Cambios guardados');
    });
  }

  protected async cancel(): Promise<void> {
    const changed = this.#draft.changed();
    const discarded = this.#draft.discard();
    await this.#router.navigate(['/profile', this.me()!.username]);
    if (!changed) return;
    this.#toasts.show('Descartaste los cambios', () => {
      this.#draft.update(discarded);
      void this.#router.navigate(['/profile/edit']);
    });
  }
}
