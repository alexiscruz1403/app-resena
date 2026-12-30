import type { OwnReview, ReviewKind } from '@vinlist/shared';

/** What is reviewed. `release`: the record a song is rated from. */
export interface Target {
  kind: ReviewKind;
  id: string;
  name: string;
  release?: string | undefined;
}
/** What a person writes. The score of a record is always null here: it is an average. */
export type Content = Pick<OwnReview, 'score' | 'body'>;
/** What the person was looking at when they made a change. */
export type Base = Content & Pick<OwnReview, 'version'>;

/** How a change ended. A pending one waits in the device for the connection. */
export type Outcome =
  | { status: 'saved'; version: number }
  | { status: 'pending' }
  | { status: 'conflict' }
  | { status: 'rejected'; message: string };

type Reviewed = Pick<Target, 'kind' | 'id'>;
export const keyOf = ({ kind, id }: Reviewed) => `${kind}:${id}`;

export const contentOf = ({ kind }: Pick<Target, 'kind'>, { score, body }: Content): Content => ({
  score: kind === 'release' ? null : score,
  body: body?.trim() || null,
});
export const sameContent = (target: Pick<Target, 'kind'>, a: Content, b: Content) =>
  JSON.stringify(contentOf(target, a)) === JSON.stringify(contentOf(target, b));
