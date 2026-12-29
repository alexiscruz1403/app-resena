import { computed, effect, inject, Injectable, signal, untracked } from '@angular/core';
import type { Me } from '@vynlist/shared';
import { Session } from '../../core/session';

export interface Draft {
  name: string;
  bio: string;
  /** A new photo, null to remove it, or undefined to leave it as it is. */
  photo: { file: Blob; preview: string } | null | undefined;
}

const from = (me: Me | null): Draft => ({
  name: me?.name ?? '',
  bio: me?.bio ?? '',
  photo: undefined,
});

/** What was not saved stays while the app is open, also on another page (PER-11). */
@Injectable({ providedIn: 'root' })
export class ProfileDraft {
  readonly #me = inject(Session).me;
  readonly #draft = signal<Draft | null>(null);
  readonly value = computed(() => this.#draft() ?? from(this.#me()));
  readonly changed = computed(() => {
    const draft = this.#draft();
    const saved = from(this.#me());
    return (
      !!draft && (draft.name !== saved.name || draft.bio !== saved.bio || draft.photo !== undefined)
    );
  });

  constructor() {
    // Another person can sign in on the same device.
    const owner = computed(() => this.#me()?.username);
    let before = owner();
    effect(() => {
      const now = owner();
      if (before !== undefined && now !== before) untracked(() => this.discard());
      before = now;
    });
  }

  update(change: Partial<Draft>): void {
    this.#draft.set({ ...this.value(), ...change });
  }

  /** Gives back what there was, to be able to undo. */
  discard(): Draft {
    const value = this.value();
    this.#draft.set(null);
    return value;
  }
}
