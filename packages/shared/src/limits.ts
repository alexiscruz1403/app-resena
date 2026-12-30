/*
 * Rules of the accounts, apart from the schemas so the web can use them without downloading Zod.
 */

/** Changes only when the terms or the privacy policy change in a way people must accept again. */
export const TERMS_VERSION = '3';

export const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;
export const USERNAME_MAX = 20;
export const NAME_MAX = 40;
export const BIO_MAX = 160;
export const EMAIL_MAX = 254;
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;
export const NOTE_MAX = 40;
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const RECENT_SEARCHES = 8;
export const REVIEW_MAX = 5000;
export const COMMENT_MAX = 1000;
export const REPORT_DETAILS_MAX = 500;
/** What the administrator writes, and the author of the content reads. */
export const RESOLUTION_MAX = 200;
export const FEED_PAGE = 10;
/** Periods of the summary of the administration (ADM-1). */
export const SUMMARY_DAYS = [7, 30, 90] as const;
/** What a record of the catalog can lack (ADM-6). */
export const MISSING = ['genre', 'cover', 'musicbrainz'] as const;
/** Of one request: a device with more sends several. */
export const SYNC_CHANGES = 50;
export const SYNC_SAVED = 20;
/** Songs or artists to rate before there are recommendations (REC-1). */
export const SCORES_TO_RECOMMEND = 5;
/** There are never less, and the page shows a few more. */
export const RECOMMENDATIONS_MIN = 10;
export const RECOMMENDATIONS_SHOWN = 12;

const CONTENT_REASONS = ['disrespect', 'personal_data', 'copied', 'spam', 'other'] as const;
/** Why each kind of content can be reported (SPEC 4.7). */
export const REPORT_REASONS = {
  review: CONTENT_REASONS,
  comment: CONTENT_REASONS,
  profile: ['impersonation', 'offensive_profile', 'personal_data', 'harassment', 'spam', 'other'],
} as const;

/** `/profile/edit` is a page, so nobody can be called like that. */
export const RESERVED_USERNAMES: readonly string[] = ['edit'];
