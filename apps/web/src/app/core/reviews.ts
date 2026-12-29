import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { effect, inject, Injectable, untracked } from '@angular/core';
import type {
  OwnReview,
  ReviewConflict,
  ReviewKind,
  SavedReview,
  SaveReview,
} from '@vynlist/shared';
import { firstValueFrom, Subject } from 'rxjs';
import { codeOf } from '../shared/forms';
import { KeptLists } from './kept-lists';
import { Session } from './session';

/** What is reviewed. `release`: the record a song is rated from. */
export interface Target {
  kind: ReviewKind;
  id: string;
  name: string;
  release?: string | undefined;
}
/** What a person writes. The score of a record is always null here: it is an average. */
export type Content = Pick<OwnReview, 'score' | 'body'>;
type Base = Content & Pick<OwnReview, 'version'>;

export const keyOf = (target: Target) => `${target.kind}:${target.id}`;

const contentOf = ({ kind }: Target, { score, body }: Content): Content => ({
  score: kind === 'release' ? null : score,
  body: body?.trim() || null,
});
export const sameContent = (target: Target, a: Content, b: Content) =>
  JSON.stringify(contentOf(target, a)) === JSON.stringify(contentOf(target, b));

export const conflictIn = (error: unknown): ReviewConflict | undefined =>
  codeOf(error) === 'version_conflict' ? (error as HttpErrorResponse).error : undefined;

/** Saves the own reviews. The pages listen to `saved` to show the new averages. */
@Injectable({ providedIn: 'root' })
export class Reviews {
  readonly saved = new Subject<{ target: Target; result: SavedReview }>();
  /** What could not be saved, so opening the same thing again still has it. */
  readonly drafts = new Map<string, Content>();
  readonly #http = inject(HttpClient);
  readonly #lists = inject(KeptLists);
  /** A request without an answer may have worked: trying again says it is the same change. */
  readonly #ops = new Map<string, string>();
  /** One at a time, so an old answer never replaces a new one. */
  #last: Promise<unknown> = Promise.resolve();

  constructor() {
    const session = inject(Session);
    let owner = untracked(session.me)?.username;
    effect(() => {
      const username = session.me()?.username;
      if (username !== owner) this.drafts.clear();
      owner = username;
    });
  }

  /** `base` is what the person was looking at when they made the change. */
  save(target: Target, base: Base, content: Content): Promise<SavedReview> {
    const { score, body } = contentOf(target, content);
    return this.#change(target, base, `save ${JSON.stringify([score, body])}`, (opId, version) =>
      this.#http.put<SavedReview>(urlOf(target), {
        opId,
        version,
        score,
        body,
        ...(target.release && { release: target.release }),
      } satisfies SaveReview),
    );
  }

  /** `scores`: of a record, also the ones of its songs. */
  remove(target: Target, base: Base, scores = false): Promise<SavedReview> {
    return this.#change(target, base, `remove ${scores}`, (opId, version) =>
      this.#http.delete<SavedReview>(urlOf(target), {
        params: { opId, version, scores, ...(target.release && { release: target.release }) },
      }),
    );
  }

  #change(
    target: Target,
    base: Base,
    what: string,
    request: (opId: string, version: number) => ReturnType<HttpClient['put']>,
  ): Promise<SavedReview> {
    const send = async (version: number): Promise<SavedReview> => {
      const change = `${keyOf(target)} ${target.release} ${version} ${what}`;
      const opId = this.#ops.get(change) ?? crypto.randomUUID();
      this.#ops.set(change, opId);
      try {
        const result = (await firstValueFrom(request(opId, version))) as SavedReview;
        this.#ops.delete(change);
        return result;
      } catch (error) {
        if (error instanceof HttpErrorResponse && error.status >= 400 && error.status < 500) {
          this.#ops.delete(change);
        }
        throw error;
      }
    };
    const run = this.#last.then(async () => {
      let result: SavedReview;
      try {
        result = await send(base.version);
      } catch (error) {
        // Only the average moved, or nothing the person can see: there is nothing to choose.
        const current = conflictIn(error)?.current;
        if (!current || !sameContent(target, current, base)) throw error;
        result = await send(current.version);
      }
      this.drafts.delete(keyOf(target));
      // The own profile has the reviews and the best and worst ones.
      this.#lists.drop('profile:', 'reviews:/api/profiles/');
      this.saved.next({ target, result });
      return result;
    });
    this.#last = run.catch(() => undefined);
    return run;
  }
}

const urlOf = ({ kind, id }: Target) => `/api/reviews/${kind}/${encodeURIComponent(id)}`;
