import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Review } from '@vinlist/shared';
import { Reactions } from '../../core/reactions';
import { Reporting } from '../../core/reporting';
import { Icon } from '../../shared/icon';
import { pluralize } from '../../shared/text';

/** Likes, comments and the button to report. */
@Component({
  selector: 'app-reaction-bar',
  imports: [Icon, RouterLink],
  host: { class: 'flex flex-wrap items-center gap-1' },
  template: `@let r = review();
    @if (r.isMine) {
      <span class="inline-flex min-h-11 items-center gap-2 px-2.5 font-semibold tabular-nums">
        <app-icon name="like" [size]="18" /><span aria-hidden="true">{{ r.likes }}</span
        ><span class="sr-only">{{ likes() }}</span>
      </span>
    } @else {
      <button
        type="button"
        class="btn like tabular-nums"
        [class.btn-quiet]="!alone()"
        [attr.aria-pressed]="r.liked"
        [attr.aria-label]="'Me gusta, ' + r.likes"
        (click)="reactions.toggleLike(r)"
      >
        <app-icon name="like" [size]="18" />{{ r.likes }}
      </button>
    }
    @if (!alone()) {
      <a
        class="btn btn-quiet tabular-nums"
        [routerLink]="['/review', r.id]"
        [attr.aria-label]="'Ver la reseña, ' + comments()"
      >
        <app-icon name="comment" [size]="18" />{{ r.commentCount }}
      </a>
    }
    @if (!r.isMine) {
      <button
        type="button"
        class="btn"
        [class.btn-quiet]="!alone()"
        [attr.aria-label]="'Denunciar la reseña de ' + r.author.name"
        (click)="reporting.target.set({ kind: 'review', id: r.id, name: r.author.name })"
      >
        <app-icon name="report" [size]="18" />{{ alone() ? 'Denunciar' : '' }}
      </button>
    }`,
  styles: `
    /* Inside a row: only the words. */
    .btn-quiet,
    .btn-quiet:disabled {
      min-width: 2.75rem;
      background: none;
      padding: 0 0.625rem;
    }
    .like[aria-pressed='true'] {
      color: var(--color-primary-text);
    }
    .like[aria-pressed='true'] path {
      fill: currentColor;
    }
  `,
})
export class ReactionBar {
  readonly review = input.required<Review>();
  /** In the page of the review, where the comments are below. */
  readonly alone = input(false);
  protected readonly reactions = inject(Reactions);
  protected readonly reporting = inject(Reporting);
  protected readonly likes = computed(() => pluralize(this.review().likes, 'me gusta', 'me gusta'));
  protected readonly comments = computed(() =>
    pluralize(this.review().commentCount, 'comentario', 'comentarios'),
  );
}
