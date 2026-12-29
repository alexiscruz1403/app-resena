import { Component, input, output } from '@angular/core';
import type { Person } from '@vynlist/shared';
import { FollowButton } from './follow-button';
import { PersonRow } from './person-row';

/** People with their follow button, or without it for oneself. */
@Component({
  selector: 'app-people-list',
  imports: [FollowButton, PersonRow],
  template: `<ul class="border-t border-line">
    @for (person of people(); track person.username) {
      <li class="border-b border-line">
        <app-person-row [person]="person" [isPrivate]="!person.isPublic && !person.isMe">
          @if (!person.isMe) {
            <app-follow-button [person]="person" />
            @if (removable()) {
              <button
                type="button"
                class="btn"
                [attr.aria-label]="'Eliminar a ' + person.name + ' de tus seguidores'"
                (click)="removed.emit(person)"
              >
                Eliminar
              </button>
            }
          }
        </app-person-row>
      </li>
    }
  </ul>`,
})
export class PeopleList {
  readonly people = input.required<Person[]>();
  /** The own followers. */
  readonly removable = input(false);
  readonly removed = output<Person>();
}
