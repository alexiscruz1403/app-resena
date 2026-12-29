import { httpResource } from '@angular/common/http';
import { Component, computed, effect, inject, input } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import type { Profile as ProfileData } from '@vynlist/shared';
import { Avatar } from '../../shared/avatar';
import { Icon } from '../../shared/icon';
import { LoadError, NotFound } from '../../shared/notices';
import { SkeletonDetail } from '../../shared/skeleton';

@Component({
  selector: 'app-profile',
  imports: [Avatar, Icon, LoadError, NotFound, RouterLink, SkeletonDetail],
  template: `@if (profile.hasValue()) {
      @let p = profile.value();
      <header class="grid gap-5 bg-hero px-4 pt-5 pb-6 text-on-violet md:px-6 md:py-7 lg:px-9">
        <div class="flex items-center gap-4">
          <app-avatar
            class="size-22 text-[2rem]"
            [name]="p.name"
            [username]="p.username"
            [photo]="p.photo"
          />
          <div class="min-w-0 flex-1 wrap-anywhere">
            <h1 class="text-[1.75rem] leading-[1.15] font-bold">{{ p.name }}</h1>
            <p>&#64;{{ p.username }}, {{ visibility() }}</p>
            @if (p.access === 'full' && p.bio) {
              <p class="mt-1 max-w-[55ch] whitespace-pre-line text-muted">{{ p.bio }}</p>
            }
          </div>
        </div>
        @if (p.access === 'full' && p.isMe) {
          <div class="flex flex-wrap gap-2.5">
            <a class="btn btn-on-hero" routerLink="/profile/edit"
              ><app-icon name="edit" [size]="18" />Editar perfil</a
            >
            <a class="btn btn-on-hero" routerLink="/account"
              ><app-icon name="settings" [size]="18" />Cuenta</a
            >
          </div>
        }
      </header>
      <div class="empty px-4 md:px-6 lg:px-9">
        @if (p.access === 'limited') {
          <app-icon class="text-ink-2" name="lock" [size]="32" />
          <h2 class="title-2">Este perfil es privado</h2>
          <p class="max-w-[55ch]">{{ p.name }} eligió no mostrar el resto de su perfil.</p>
        } @else {
          <app-icon class="text-ink-2" name="disc" [size]="32" />
          <h2 class="title-2">
            {{ p.isMe ? 'Tus reseñas, en camino' : 'Todavía no hay reseñas' }}
          </h2>
          <p class="max-w-[55ch]">
            {{
              p.isMe
                ? 'Tus puntajes están en cada disco. Pronto vas a ver tus reseñas también acá.'
                : 'Pronto vas a ver acá lo que puntúa ' + p.name + '.'
            }}
          </p>
        }
      </div>
    } @else if (profile.isLoading()) {
      <app-skeleton-detail message="Cargando el perfil" />
    } @else {
      <div class="px-4 py-8 md:px-6 lg:px-9">
        @if (notFound()) {
          <app-not-found
            heading="Este perfil no está disponible"
            [link]="{ path: '/', text: 'Ir al inicio' }"
          />
        } @else {
          <h1 class="sr-only">Perfil</h1>
          <app-load-error heading="No pudimos cargar el perfil" (retry)="profile.reload()" />
        }
      </div>
    }`,
})
export class Profile {
  readonly username = input.required<string>();
  protected readonly profile = httpResource<ProfileData>(
    () => `/api/profiles/${encodeURIComponent(this.username())}`,
  );
  protected readonly notFound = computed(() => [400, 404].includes(this.profile.statusCode() ?? 0));
  protected readonly visibility = computed(() => {
    const p = this.profile.value();
    return p?.access === 'full' && p.isPublic ? 'perfil público' : 'perfil privado';
  });

  constructor() {
    const title = inject(Title);
    effect(() => {
      if (this.profile.hasValue()) title.setTitle(`${this.profile.value().name} · Vynlist`);
    });
  }
}
