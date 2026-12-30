import { Component, computed, input, viewChild } from '@angular/core';
import type { PersonCard } from '@vinlist/shared';
import { Avatar } from '../../shared/avatar';
import { CopyLink } from '../../shared/copy-link';
import { Dialog } from '../../shared/dialog';

/** The link of a public profile, and how it looks when it is sent (PER-6). */
@Component({
  selector: 'app-share-profile',
  host: { class: 'contents' },
  imports: [Avatar, CopyLink, Dialog],
  template: `<app-dialog heading="Compartir tu perfil">
    @let p = person();
    <p>Así se ve el enlace al mandarlo:</p>
    <div class="overflow-hidden rounded-base border border-line">
      <div class="flex items-center gap-3.5 p-4">
        <app-avatar
          class="size-16 text-[1.5rem]"
          [name]="p.name"
          [username]="p.username"
          [photo]="p.photo"
        />
        <span class="min-w-0 wrap-anywhere">
          <b class="block text-[1.25rem] leading-tight font-bold">{{ p.name }}</b>
          &#64;{{ p.username }}
        </span>
      </div>
      <p class="bg-surface-2 px-4 py-2 text-[0.875rem] wrap-anywhere">{{ host }}</p>
    </div>
    <app-copy-link [url]="url()">
      <button type="button" class="btn" (click)="close()">Listo</button>
    </app-copy-link>
    <p class="text-[0.875rem] text-ink-2">
      Quien no tiene cuenta ve solo tu foto, tu nombre y tu usuario. Si pasás a privado, el enlace
      deja de mostrarlos.
    </p>
  </app-dialog>`,
})
export class ShareProfile {
  readonly person = input.required<PersonCard>();
  protected readonly host = location.host;
  protected readonly url = computed(() => `${location.origin}/profile/${this.person().username}`);
  private readonly dialog = viewChild.required(Dialog);

  open(): void {
    this.dialog().open();
  }
  protected close(): void {
    this.dialog().close();
  }
}
