import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { PersonCard } from '@vynlist/shared';
import { Avatar } from '../../shared/avatar';

/** Who it is. The actions go inside. */
@Component({
  selector: 'app-person-row',
  imports: [Avatar, RouterLink],
  host: { class: 'flex flex-wrap items-center gap-2 py-2' },
  template: `<a
      class="row-link flex min-h-11 min-w-0 flex-[1_1_9rem] items-center gap-3 rounded-base"
      [routerLink]="['/profile', person().username]"
    >
      <app-avatar
        class="size-11"
        [name]="person().name"
        [username]="person().username"
        [photo]="person().photo"
      />
      <span class="min-w-0">
        <b class="block font-semibold wrap-anywhere">{{ person().name }}</b>
        <small class="block text-[0.875rem] text-ink-2 wrap-anywhere"
          >&#64;{{ person().username }}{{ isPrivate() ? ', privado' : '' }}</small
        >
      </span>
    </a>
    <div class="flex flex-wrap gap-2 empty:hidden"><ng-content /></div>`,
})
export class PersonRow {
  readonly person = input.required<PersonCard>();
  readonly isPrivate = input(false);
}
