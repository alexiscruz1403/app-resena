import { effect, inject, Injectable, untracked } from '@angular/core';
import type { Base, Content, Outcome, Target } from './changes';
import { keyOf } from './changes';
import { KeptLists } from './kept-lists';
import { Session } from './session';
import { Sync } from './sync';

/** Saves the own reviews. The pages listen to `saved` to show the new averages. */
@Injectable({ providedIn: 'root' })
export class Reviews {
  readonly #sync = inject(Sync);
  readonly #lists = inject(KeptLists);
  readonly saved = this.#sync.applied;
  /** What was written and not saved, so opening the same thing again still has it. */
  readonly drafts = new Map<string, Content>();

  constructor() {
    const session = inject(Session);
    let owner = untracked(session.me)?.username;
    effect(() => {
      const username = session.me()?.username;
      if (username !== owner) this.drafts.clear();
      owner = username;
    });
    // The own profile has the reviews and the best and worst ones. For the whole visit.
    this.saved.subscribe(() => this.#lists.drop('profile:', 'reviews:/api/profiles/'));
  }

  /** `base` is what the person was looking at when they made the change. It never fails. */
  save(target: Target, base: Base, content: Content): Promise<Outcome> {
    return this.#done(target, this.#sync.save(target, base, content));
  }

  /** `scores`: of a record, also the ones of its songs. */
  remove(target: Target, base: Base, scores = false): Promise<Outcome> {
    return this.#done(target, this.#sync.remove(target, base, scores));
  }

  async #done(target: Target, change: Promise<Outcome>): Promise<Outcome> {
    const outcome = await change;
    if (outcome.status !== 'rejected') this.drafts.delete(keyOf(target));
    return outcome;
  }
}
