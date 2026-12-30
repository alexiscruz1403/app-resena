import { httpResource } from '@angular/common/http';
import { Component, computed, effect, inject, input } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';
import type { PersonCard } from '@vynlist/shared';
import { Avatar } from '../../shared/avatar';
import { LoadError } from '../../shared/notices';
import { LegalLinks } from '../legal/legal-links';

/** What someone without a session sees of a shared link: the same for a private or missing one. */
@Component({
  selector: 'app-public-profile',
  imports: [Avatar, LegalLinks, LoadError, RouterLink],
  template: `<div class="access">
    @if (person.hasValue()) {
      @let p = person.value();
      <app-avatar
        class="justify-self-center md:justify-self-start size-22 text-[2rem]"
        [name]="p.name"
        [username]="p.username"
        [photo]="p.photo"
      />
      <div class="wrap-anywhere">
        <h1 class="title-1" tabindex="-1">{{ p.name }}</h1>
        <p>&#64;{{ p.username }}</p>
      </div>
      <p>Puntúa y reseña música en Vynlist. Para ver sus reseñas hace falta tener una cuenta.</p>
      <a class="btn btn-primary" routerLink="/login" [queryParams]="next()">Iniciar sesión</a>
      <p class="text-[0.875rem] text-ink-2">Las cuentas se crean con invitación.</p>
    } @else if (person.isLoading()) {
      <h1 class="sr-only" tabindex="-1">Cargando el perfil</h1>
      <i class="bone after-200ms size-22 rounded-full" aria-hidden="true"></i>
    } @else if (notFound()) {
      <h1 class="title-1" tabindex="-1">Este perfil no está disponible</h1>
      <p>Puede que no exista o que sea privado. Si tenés cuenta, iniciá sesión para buscarlo.</p>
      <a class="btn btn-primary" routerLink="/login" [queryParams]="next()">Iniciar sesión</a>
    } @else {
      <h1 class="sr-only" tabindex="-1">Perfil</h1>
      <app-load-error heading="No pudimos cargar el perfil" (retry)="person.reload()" />
    }
    <app-legal-links />
  </div>`,
})
export class PublicProfile {
  readonly username = input.required<string>();
  protected readonly person = httpResource<PersonCard>(
    () => `/api/public/profiles/${encodeURIComponent(this.username())}`,
  );
  protected readonly notFound = computed(() => [400, 404].includes(this.person.statusCode() ?? 0));
  protected readonly next = computed(() => ({ next: `/profile/${this.username()}` }));

  constructor() {
    const title = inject(Title);
    effect(() => {
      if (this.person.hasValue()) title.setTitle(`${this.person.value().name} · Vynlist`);
    });
  }
}
