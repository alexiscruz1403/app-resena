import { z } from 'zod';
import { releaseKindSchema, resourceIdSchema } from './catalog.js';
import { COMMENT_MAX, REVIEW_MAX } from './limits.js';
import { SCORE_MAX, SCORE_MIN } from './scores.js';
import { personCardSchema } from './social.js';

export const reviewKindSchema = z.enum(['recording', 'release', 'artist']);
export type ReviewKind = z.infer<typeof reviewKindSchema>;

const scoreSchema = z
  .number()
  .min(SCORE_MIN)
  .max(SCORE_MAX)
  .refine((score) => Math.abs(score * 10 - Math.round(score * 10)) < 1e-9, {
    message: 'One decimal at most',
  });

/** What a person has in a resource. Version 0 when there was never anything. */
export const ownReviewSchema = z.object({
  /** Null when there is no review now. */
  id: z.uuid().nullable(),
  version: z.number().int(),
  score: z.number().nullable(),
  body: z.string().nullable(),
});
export type OwnReview = z.infer<typeof ownReviewSchema>;

export const ownSongSchema = ownReviewSchema.extend({
  disc: z.number().int(),
  position: z.number().int(),
  /** What the address of its review uses. */
  trackId: z.string(),
  /** Other records with the same song, and the same score. */
  alsoIn: z.array(z.string()),
});
export type OwnSong = z.infer<typeof ownSongSchema>;

/** `score` is the average of the rated songs, so it is partial until `rated` gets to `total`. */
export const ownReleaseSchema = ownReviewSchema.extend({
  rated: z.number().int(),
  total: z.number().int(),
  songs: z.array(ownSongSchema),
});
export type OwnRelease = z.infer<typeof ownReleaseSchema>;

export const ownArtistSchema = ownReviewSchema.extend({
  /** Of the songs of the artist this person rated. */
  songs: z.object({ average: z.number().nullable(), count: z.number().int() }),
});
export type OwnArtist = z.infer<typeof ownArtistSchema>;

/** Identifies the change: sending it again does nothing. */
const opIdSchema = z.uuid();
const versionSchema = z.coerce.number().int().min(0);

export const saveReviewSchema = z.object({
  opId: opIdSchema,
  /** The one this change starts from. */
  version: versionSchema,
  /** Missing in a record: it is the average of its songs. */
  score: scoreSchema.nullable().default(null),
  body: z
    .string()
    .trim()
    .max(REVIEW_MAX)
    .nullable()
    .default(null)
    .transform((body) => body || null),
  /** Of a song: the record whose page it is rated from. */
  release: resourceIdSchema.optional(),
});
export type SaveReview = z.input<typeof saveReviewSchema>;
export type SaveReviewData = z.output<typeof saveReviewSchema>;

export const deleteReviewSchema = z.object({
  opId: opIdSchema,
  version: versionSchema,
  /** Of a record: also removes the scores of its songs, everywhere. */
  scores: z.stringbool().default(false),
  release: resourceIdSchema.optional(),
});

export type DeleteReview = z.output<typeof deleteReviewSchema>;

/** What the resource looks like after the change. `release` when a song was rated from its page. */
export const savedReviewSchema = z.object({
  version: z.number().int(),
  release: ownReleaseSchema.nullable(),
  artist: ownArtistSchema.nullable(),
});
export type SavedReview = z.infer<typeof savedReviewSchema>;

/** Another device changed the review first. */
export const reviewConflictSchema = z.object({
  error: z.literal('version_conflict'),
  message: z.string(),
  current: ownReviewSchema,
  sent: z.object({ score: z.number().nullable(), body: z.string().nullable() }),
});
export type ReviewConflict = z.infer<typeof reviewConflictSchema>;

/** What the author of the review of a record has in one of its songs. */
const reviewSongSchema = z.object({
  disc: z.number().int(),
  position: z.number().int(),
  /** Its own review, when it has a text to open. */
  id: z.uuid().nullable(),
  /** Null when it is not known, or while Spotify does not answer. */
  title: z.string().nullable(),
  score: z.number().nullable(),
  body: z.string().nullable(),
});
export type ReviewSong = z.infer<typeof reviewSongSchema>;

/** Everything a review shows on its own (RES-5). What is not known is null. */
export const reviewSchema = z.object({
  id: z.uuid(),
  kind: reviewKindSchema,
  score: z.number().nullable(),
  body: z.string().nullable(),
  version: z.number().int(),
  /** Since when it is in the feed or, if it is not there, since when it exists. */
  date: z.iso.datetime(),
  /** Hidden by the administration: only its author gets it. */
  hidden: z.boolean(),
  likes: z.number().int(),
  liked: z.boolean(),
  commentCount: z.number().int(),
  /** Only in a record. */
  tracks: z.object({ rated: z.number().int(), total: z.number().int() }).nullable(),
  /** Only in a record opened on its own: all of them, rated or not. */
  songs: z.array(reviewSongSchema).nullable(),
  author: personCardSchema,
  isMine: z.boolean(),
  resource: z.object({
    /** What the address of the review uses: of a song, its own. */
    id: z.string(),
    title: z.string().nullable(),
    artists: z.array(z.string()),
    /** The record of a song, or the reviewed record. */
    release: z
      .object({ id: z.string(), title: z.string().nullable(), kind: releaseKindSchema.nullable() })
      .nullable(),
    year: z.number().int().nullable(),
    genres: z.array(z.string()),
    cover: z.url().nullable(),
    /** Whether something of this comes from Spotify, which asks to be named. */
    fromSpotify: z.boolean(),
  }),
});
export type Review = z.infer<typeof reviewSchema>;

export const commentSchema = z.object({
  id: z.uuid(),
  author: personCardSchema,
  isMine: z.boolean(),
  body: z.string(),
  createdAt: z.iso.datetime(),
  edited: z.boolean(),
  hidden: z.boolean(),
});
export type Comment = z.infer<typeof commentSchema>;

export const reviewPageSchema = reviewSchema.extend({ comments: z.array(commentSchema) });
export type ReviewPage = z.infer<typeof reviewPageSchema>;

export const newCommentSchema = z.object({ body: z.string().trim().min(1).max(COMMENT_MAX) });

export const likesSchema = z.object({ likes: z.number().int(), liked: z.boolean() });
export type Likes = z.infer<typeof likesSchema>;

/** The place of the last review received: when it was published, to the microsecond, and its id. */
const cursorSchema = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z_[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)
  .refine((cursor) => !Number.isNaN(Date.parse(cursor.slice(0, 27))));
export const reviewListQuerySchema = z.object({ after: cursorSchema.optional() });
export const reviewListSchema = z.object({
  reviews: z.array(reviewSchema),
  /** Value of `after` for the next ones. Null when there are no more. */
  next: z.string().nullable(),
});
export type ReviewList = z.infer<typeof reviewListSchema>;

/** The record to go on with: the last one half rated or, without any, the last one rated. */
export const currentReleaseSchema = z.object({ releaseId: z.string().nullable() });
export type CurrentRelease = z.infer<typeof currentReleaseSchema>;

/** What the others think of a record or an artist. */
export const resourceReviewsSchema = z.object({
  /** Of everyone who rated it, also with a private profile. Null when nobody did. */
  average: z.object({ score: z.number(), count: z.number().int() }).nullable(),
  top: z.array(reviewSchema),
});
export type ResourceReviews = z.infer<typeof resourceReviewsSchema>;
