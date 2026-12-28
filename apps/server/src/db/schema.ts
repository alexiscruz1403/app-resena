import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

/** Settings the administrator changes without a new deploy. */
export const appSetting = pgTable('app_setting', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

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
