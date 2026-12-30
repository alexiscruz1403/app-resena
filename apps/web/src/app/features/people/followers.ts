import { httpResource } from '@angular/common/http';
import {
  Component,
  computed,
  effect,
  type ElementRef,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterLink, RouterLinkActive } from '@angular/router';
import type { Followers as FollowersData, Person } from '@vinlist/shared';
import { Social } from '../../core/social';
import { Confirm } from '../../shared/confirm';
import { messageOf } from '../../shared/forms';
import { LoadError, NotFound } from '../../shared/notices';
import { SkeletonRows } from '../../shared/skeleton';
import { Toasts } from '../../shared/toasts';
import { PeopleList } from './people-list';

/** The followers of a person, or who they follow (SEG-6). */
@Component({
  selector: 'app-followers',
  imports: [LoadError, NotFound, PeopleList, RouterLink, RouterLinkActive, SkeletonRows],
  template: `<div class="page">
    @if (list.hasValue()) {
      @let l = list.value();
      <h1 #heading class="title-1 outline-none" tabindex="-1">{{ title() }}</h1>
      <nav class="flex flex-wrap gap-2" aria-label="Listas">
        <a
          class="btn"
          [routerLink]="['/profile', username(), 'followers']"
          routerLinkActive="btn-primary"
          ariaCurrentWhenActive="page"
          >Seguidores ({{ l.counts.followers }})</a
        >
        <a
          class="btn"
          [routerLink]="['/profile', username(), 'following']"
          routerLinkActive="btn-primary"
          ariaCurrentWhenActive="page"
          >Seguidos ({{ l.counts.following }})</a
        >
      </nav>
      @if (l.people.length) {
        <app-people-list
          class="glass box block"
          [people]="l.people"
          [removable]="l.isMe && kind() === 'followers'"
          (removed)="remove($event)"
        />
      } @else {
        <p>{{ nobody() }}</p>
      }
      <a class="link justify-self-start" [routerLink]="['/profile', username()]">{{
        l.isMe ? 'Volver a tu perfil' : 'Volver al perfil de ' + l.owner.name
      }}</a>
    } @else if (list.isLoading()) {
      <h1 class="sr-only" tabindex="-1">Cargando la lista</h1>
      <app-skeleton-rows [coverSize]="2.75" />
    } @else if (notFound()) {
      <app-not-found
        heading="Esta lista no está disponible"
        [link]="{ path: '/', text: 'Ir al inicio' }"
      />
    } @else {
      <h1 class="sr-only" tabindex="-1">Seguidores</h1>
      <app-load-error heading="No pudimos cargar la lista" (retry)="list.reload()" />
    }
  </div>`,
})
export class Followers {
  readonly username = input.required<string>();
  /** From the route. */
  readonly kind = input.required<'followers' | 'following'>();
  protected readonly list = httpResource<FollowersData>(
    () => `/api/profiles/${encodeURIComponent(this.username())}/${this.kind()}`,
  );
  protected readonly notFound = computed(() => [400, 404].includes(this.list.statusCode() ?? 0));
  protected readonly title = computed(() => {
    const { isMe, owner } = this.list.value()!;
    if (this.kind() === 'followers') return isMe ? 'Tus seguidores' : `Seguidores de ${owner.name}`;
    return isMe ? 'A quiénes seguís' : `Seguidos de ${owner.name}`;
  });
  protected readonly nobody = computed(() => {
    if (this.kind() === 'followers') return 'Todavía no hay seguidores.';
    return this.list.value()!.isMe ? 'Todavía no seguís a nadie.' : 'Todavía no sigue a nadie.';
  });
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  readonly #social = inject(Social);
  readonly #confirm = inject(Confirm);
  readonly #toasts = inject(Toasts);

  constructor() {
    const title = inject(Title);
    effect(() => {
      if (this.list.hasValue()) title.setTitle(`${this.title()} · Vinlist`);
    });
  }

  protected async remove({ username, name }: Person): Promise<void> {
    const sure = await this.#confirm.ask({
      heading: `¿Eliminar a ${name} de tus seguidores?`,
      text: [
        'No le avisamos. Si tu perfil es privado, deja de verlo hasta que te mande otra solicitud y la aceptes.',
      ],
      action: 'Eliminar',
    });
    if (!sure) return;
    try {
      await this.#social.removeFollower(username);
      this.#toasts.show(`${name} ya no te sigue`);
      this.list.reload();
      this.heading()?.nativeElement.focus();
    } catch (error) {
      this.#toasts.show(messageOf(error));
    }
  }
}
