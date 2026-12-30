import type {
  AdminActionKind,
  Reason,
  ReportKind,
  ReportReason,
  SearchKind,
} from '@vinlist/shared';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/** With a reason, only the author sees it. `hidden_seen_at`: when they opened the notice. */
const hiddenColumns = () => ({
  hiddenReason: text('hidden_reason'),
  hiddenAt: timestamp('hidden_at', { withTimezone: true }),
  hiddenSeenAt: timestamp('hidden_seen_at', { withTimezone: true }),
});

/** Settings the administrator changes without a new deploy. */
export const appSetting = pgTable('app_setting', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/*
 * Accounts. Better Auth owns `session`, `account` and `verification`; the names of the columns in
 * TypeScript are the ones it expects.
 */

export const appUser = pgTable(
  'app_user',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    username: text('username').notNull().unique(),
    name: text('name').notNull(),
    email: text('email').notNull().unique(),
    emailVerified: boolean('email_verified').notNull().default(false),
    bio: text('bio'),
    /** Name of the file in FILES_DIR, without the extension. */
    image: text('avatar_url'),
    isPublic: boolean('is_public').notNull().default(false),
    ...hiddenColumns(),
    role: text('role', { enum: ['user', 'admin'] })
      .notNull()
      .default('user'),
    termsVersion: text('terms_version').notNull(),
    termsAcceptedAt: timestamp('terms_accepted_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('app_user_username', sql`${t.username} ~ '^[a-z0-9_]{3,20}$'`),
    check('app_user_name', sql`char_length(${t.name}) BETWEEN 1 AND 40`),
    check('app_user_email', sql`${t.email} = lower(${t.email})`),
    check('app_user_bio', sql`char_length(${t.bio}) <= 160`),
    check('app_user_role', sql`${t.role} IN ('user', 'admin')`),
    // There is one administrator, and the panel and the terms count on it.
    uniqueIndex('app_user_one_admin')
      .on(t.role)
      .where(sql`${t.role} = 'admin'`),
  ],
);

export const session = pgTable(
  'session',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    token: text('token').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('session_user_id_idx').on(t.userId)],
);

export const account = pgTable(
  'account',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    /** Hash of the password. */
    password: text('password'),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('account_provider_account').on(t.providerId, t.accountId)],
);

export const verification = pgTable(
  'verification',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('verification_identifier_idx').on(t.identifier)],
);

/** Lets someone without a session confirm, or correct, the email they registered with. */
export const pendingConfirmation = pgTable(
  'pending_confirmation',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('pending_confirmation_user_id_idx').on(t.userId)],
);

export const invitation = pgTable(
  'invitation',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tokenHash: text('token_hash').notNull().unique(),
    /** Only the command that creates the first account makes one for an administrator. */
    role: text('role', { enum: ['user', 'admin'] })
      .notNull()
      .default('user'),
    createdBy: uuid('created_by').references(() => appUser.id, { onDelete: 'set null' }),
    /** Set when someone registers; `used_at`, when they confirm their email. */
    usedBy: uuid('used_by').references(() => appUser.id, { onDelete: 'set null' }),
    usedAt: timestamp('used_at', { withTimezone: true }),
    note: text('note'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [
    check('invitation_note', sql`char_length(${t.note}) <= 40`),
    check('invitation_role', sql`${t.role} IN ('user', 'admin')`),
  ],
);

export const searchHistory = pgTable(
  'search_history',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    query: text('query').notNull(),
    filters: jsonb('filters').$type<{ kind?: SearchKind; artist?: string }>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // The same search again only moves up in the list.
    unique('search_history_once').on(t.userId, t.query, t.filters),
    index('search_history_recent_idx').on(t.userId, t.createdAt.desc()),
  ],
);

/*
 * Catalog. Every text here comes from MusicBrainz or from a manual entry, never from Spotify:
 * its terms only allow a temporary copy, which lives in Redis (docs/LEGAL.md, 2.1).
 */

export const artist = pgTable('artist', {
  id: uuid('id').primaryKey().defaultRandom(),
  mbid: uuid('mbid').unique(),
  name: text('name'),
});

export const recording = pgTable(
  'recording',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    isrc: text('isrc').unique(),
    mbid: uuid('mbid').unique(),
    title: text('title'),
    durationMs: integer('duration_ms'),
  },
  (t) => [check('recording_identified', sql`num_nonnulls(${t.isrc}, ${t.mbid}, ${t.title}) >= 1`)],
);

/** Two songs an administrator said are not the same one, so they are not proposed again. */
export const distinctRecording = pgTable(
  'distinct_recording',
  {
    firstId: uuid('first_id')
      .notNull()
      .references(() => recording.id, { onDelete: 'cascade' }),
    secondId: uuid('second_id')
      .notNull()
      .references(() => recording.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.firstId, t.secondId] }),
    // Each pair has one place.
    check('distinct_recording_order', sql`${t.firstId} < ${t.secondId}`),
    index('distinct_recording_second_id_idx').on(t.secondId),
  ],
);

export const releaseGroup = pgTable(
  'release_group',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** Not unique: the standard and the deluxe edition are two records with the same MBID. */
    mbid: uuid('mbid'),
    title: text('title'),
    kind: text('kind', { enum: ['album', 'ep', 'single', 'other'] }).notNull(),
    year: smallint('year'),
    trackCount: smallint('track_count').notNull(),
    /** Whether Cover Art Archive has a cover. Null until the worker asks. */
    hasCover: boolean('has_cover'),
    coverCheckedAt: timestamp('cover_checked_at', { withTimezone: true }),
  },
  (t) => [
    check('release_group_kind', sql`${t.kind} IN ('album', 'ep', 'single', 'other')`),
    check('release_group_track_count', sql`${t.trackCount} > 0`),
  ],
);

export const track = pgTable(
  'track',
  {
    releaseGroupId: uuid('release_group_id')
      .notNull()
      .references(() => releaseGroup.id, { onDelete: 'cascade' }),
    disc: smallint('disc').notNull(),
    position: smallint('position').notNull(),
    recordingId: uuid('recording_id')
      .notNull()
      .references(() => recording.id),
  },
  (t) => [
    primaryKey({ columns: [t.releaseGroupId, t.disc, t.position] }),
    index('track_recording_id_idx').on(t.recordingId),
  ],
);

/** Ids of each provider. Adding or changing one does not touch the other tables. */
export const externalRef = pgTable(
  'external_ref',
  {
    provider: text('provider', { enum: ['spotify', 'itunes'] }).notNull(),
    kind: text('kind', { enum: ['recording', 'release_group', 'artist'] }).notNull(),
    externalId: text('external_id').notNull(),
    recordingId: uuid('recording_id').references(() => recording.id, { onDelete: 'cascade' }),
    releaseGroupId: uuid('release_group_id').references(() => releaseGroup.id, {
      onDelete: 'cascade',
    }),
    artistId: uuid('artist_id').references(() => artist.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.kind, t.externalId] }),
    check('external_ref_provider', sql`${t.provider} IN ('spotify', 'itunes')`),
    check('external_ref_kind', sql`${t.kind} IN ('recording', 'release_group', 'artist')`),
    check(
      'external_ref_one_target',
      sql`num_nonnulls(${t.recordingId}, ${t.releaseGroupId}, ${t.artistId}) = 1`,
    ),
    index('external_ref_recording_id_idx').on(t.recordingId),
    index('external_ref_release_group_id_idx').on(t.releaseGroupId),
    index('external_ref_artist_id_idx').on(t.artistId),
  ],
);

export const artistCredit = pgTable(
  'artist_credit',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    artistId: uuid('artist_id')
      .notNull()
      .references(() => artist.id),
    recordingId: uuid('recording_id').references(() => recording.id, { onDelete: 'cascade' }),
    releaseGroupId: uuid('release_group_id').references(() => releaseGroup.id, {
      onDelete: 'cascade',
    }),
    position: smallint('position').notNull(),
  },
  (t) => [
    check('artist_credit_one_target', sql`num_nonnulls(${t.recordingId}, ${t.releaseGroupId}) = 1`),
    index('artist_credit_artist_id_idx').on(t.artistId),
    index('artist_credit_recording_id_idx').on(t.recordingId),
    index('artist_credit_release_group_id_idx').on(t.releaseGroupId),
  ],
);

export const genre = pgTable('genre', {
  id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
  name: text('name').notNull().unique(),
});

export const resourceGenre = pgTable(
  'resource_genre',
  {
    genreId: integer('genre_id')
      .notNull()
      .references(() => genre.id),
    releaseGroupId: uuid('release_group_id').references(() => releaseGroup.id, {
      onDelete: 'cascade',
    }),
    artistId: uuid('artist_id').references(() => artist.id, { onDelete: 'cascade' }),
    /** 0 is the most voted genre in MusicBrainz. */
    position: smallint('position').notNull().default(0),
  },
  (t) => [
    check('resource_genre_one_target', sql`num_nonnulls(${t.releaseGroupId}, ${t.artistId}) = 1`),
    unique('resource_genre_once').on(t.genreId, t.releaseGroupId, t.artistId).nullsNotDistinct(),
    index('resource_genre_release_group_id_idx').on(t.releaseGroupId),
    index('resource_genre_artist_id_idx').on(t.artistId),
  ],
);

/*
 * Reviews. The score belongs to the recording, so a song has the same one on every record.
 */

export const review = pgTable(
  'review',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    recordingId: uuid('recording_id').references(() => recording.id),
    releaseGroupId: uuid('release_group_id').references(() => releaseGroup.id),
    artistId: uuid('artist_id').references(() => artist.id),
    /** Of a record, the average of its songs: it is never written by hand. */
    score: numeric('score', { precision: 4, scale: 2, mode: 'number' }),
    /** Only in a record: how many of its songs have a score. */
    tracksRated: smallint('tracks_rated'),
    body: text('body'),
    /** The record whose page the song was rated from. */
    viaReleaseGroupId: uuid('via_release_group_id').references(() => releaseGroup.id),
    ...hiddenColumns(),
    /** Goes up with each change, to notice when two devices changed the same review. */
    version: integer('version').notNull().default(1),
    /** With a value, it goes in the feed. */
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** The row stays, so the version never starts again. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    check(
      'review_one_target',
      sql`num_nonnulls(${t.recordingId}, ${t.releaseGroupId}, ${t.artistId}) = 1`,
    ),
    check('review_score', sql`${t.score} BETWEEN 1 AND 10`),
    // Only the average of a record can have two decimals.
    check(
      'review_score_decimals',
      sql`${t.releaseGroupId} IS NOT NULL OR ${t.score} = round(${t.score}, 1)`,
    ),
    unique('review_recording_once').on(t.userId, t.recordingId),
    unique('review_release_group_once').on(t.userId, t.releaseGroupId),
    unique('review_artist_once').on(t.userId, t.artistId),
    index('review_recording_id_idx').on(t.recordingId),
    index('review_release_group_id_idx').on(t.releaseGroupId),
    index('review_artist_id_idx').on(t.artistId),
    index('review_published_idx')
      .on(t.userId, t.publishedAt.desc(), t.id.desc())
      .where(sql`${t.publishedAt} IS NOT NULL`),
  ],
);

/** Changes already applied, so sending one again does nothing. Never has what a person wrote. */
export const syncOp = pgTable(
  'sync_op',
  {
    opId: uuid('op_id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    result: jsonb('result').$type<{ reviewId: string | null; version: number }>().notNull(),
    appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sync_op_user_id_idx').on(t.userId)],
);

/**
 * The candidates for a person, best first. Always read and replaced as a whole. It does not point to
 * the catalog: what is recommended is usually not registered yet.
 */
export const recommendation = pgTable('recommendation', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => appUser.id, { onDelete: 'cascade' }),
  items: jsonb('items').$type<StoredRecommendation[]>().notNull(),
  generatedAt: timestamp('generated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Every text comes from MusicBrainz. Of Spotify there is only the id. */
export interface StoredRecommendation {
  kind: 'release' | 'artist';
  id: string;
  mbid: string | null;
  title: string;
  artists: string[];
  year: number | null;
  reason: Reason;
}

/*
 * Between people.
 */

export const userFollow = pgTable(
  'user_follow',
  {
    followerId: uuid('follower_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    followedId: uuid('followed_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    status: text('status', { enum: ['pending', 'accepted'] }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.followerId, t.followedId] }),
    check('user_follow_other', sql`${t.followerId} <> ${t.followedId}`),
    check('user_follow_status', sql`${t.status} IN ('pending', 'accepted')`),
    check('user_follow_accepted', sql`(${t.status} = 'accepted') = (${t.acceptedAt} IS NOT NULL)`),
    index('user_follow_followed_idx').on(t.followedId, t.status),
  ],
);

export const userBlock = pgTable(
  'user_block',
  {
    blockerId: uuid('blocker_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    blockedId: uuid('blocked_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.blockerId, t.blockedId] }),
    check('user_block_other', sql`${t.blockerId} <> ${t.blockedId}`),
    index('user_block_blocked_idx').on(t.blockedId),
  ],
);

export const reviewLike = pgTable(
  'review_like',
  {
    reviewId: uuid('review_id')
      .notNull()
      .references(() => review.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.reviewId, t.userId] }),
    index('review_like_user_id_idx').on(t.userId),
  ],
);

export const reviewComment = pgTable(
  'review_comment',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reviewId: uuid('review_id')
      .notNull()
      .references(() => review.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    body: text('body').notNull(),
    ...hiddenColumns(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
  },
  (t) => [
    index('review_comment_review_idx').on(t.reviewId, t.createdAt),
    index('review_comment_user_id_idx').on(t.userId),
  ],
);

/** Exactly one of `review_id`, `comment_id` and `profile_id` has a value. */
export const contentReport = pgTable(
  'content_report',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    reporterId: uuid('reporter_id').references(() => appUser.id, { onDelete: 'set null' }),
    reviewId: uuid('review_id').references(() => review.id, { onDelete: 'cascade' }),
    commentId: uuid('comment_id').references(() => reviewComment.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id').references(() => appUser.id, { onDelete: 'cascade' }),
    reason: text('reason').$type<ReportReason>().notNull(),
    details: text('details'),
    status: text('status', { enum: ['open', 'hidden', 'dismissed'] })
      .notNull()
      .default('open'),
    resolution: text('resolution'),
    resolvedBy: uuid('resolved_by').references(() => appUser.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (t) => [
    check(
      'content_report_one_target',
      sql`num_nonnulls(${t.reviewId}, ${t.commentId}, ${t.profileId}) = 1`,
    ),
    check(
      'content_report_reason',
      sql`${t.reason} IN ('disrespect', 'personal_data', 'copied', 'impersonation', 'offensive_profile', 'harassment', 'spam', 'other')`,
    ),
    check('content_report_details', sql`char_length(${t.details}) <= 500`),
    check('content_report_status', sql`${t.status} IN ('open', 'hidden', 'dismissed')`),
    check(
      'content_report_resolved',
      sql`${t.status} = 'open' OR (${t.resolution} IS NOT NULL AND ${t.resolvedAt} IS NOT NULL)`,
    ),
    // One open report for each person and content.
    uniqueIndex('content_report_open_once')
      .on(t.reporterId, sql`coalesce(${t.reviewId}, ${t.commentId}, ${t.profileId})`)
      .where(sql`${t.status} = 'open'`),
    index('content_report_status_idx').on(t.status, t.createdAt.desc()),
    index('content_report_review_id_idx').on(t.reviewId),
    index('content_report_comment_id_idx').on(t.commentId),
    index('content_report_profile_id_idx').on(t.profileId),
  ],
);

/** What the administrator did. Only identifiers, never a text somebody wrote. */
export const adminAction = pgTable(
  'admin_action',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    adminId: uuid('admin_id').references(() => appUser.id, { onDelete: 'set null' }),
    action: text('action').$type<AdminActionKind>().notNull(),
    target: jsonb('target').$type<ActionTarget>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('admin_action_recent_idx').on(t.createdAt.desc())],
);

export interface ActionTarget {
  /** Of a report: what was reported, its id and whose it is. */
  content?: ReportKind;
  id?: string;
  userId?: string;
  releaseId?: string;
  recordingId?: string;
  invitationId?: string;
}
