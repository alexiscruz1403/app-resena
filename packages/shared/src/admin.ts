import { z } from 'zod';
import { releaseKindSchema } from './catalog.js';
import { NOTE_MAX } from './limits.js';

export const invitationSchema = z.object({
  id: z.uuid(),
  note: z.string().nullable(),
  expiresAt: z.iso.datetime(),
  expired: z.boolean(),
});
export type Invitation = z.infer<typeof invitationSchema>;

/** `guests` includes the accounts that still have to confirm their email. */
export const registrationSchema = z.object({
  open: z.boolean(),
  maxGuests: z.number().int(),
  guests: z.number().int(),
  invitations: z.array(invitationSchema),
  free: z.number().int(),
});
export type Registration = z.infer<typeof registrationSchema>;

export const newInvitationSchema = z.object({ note: z.string().trim().max(NOTE_MAX).optional() });
/** The only time the link is shown: the database has its hash. */
export const createdInvitationSchema = z.object({ url: z.url() });
export type CreatedInvitation = z.infer<typeof createdInvitationSchema>;

const titleSchema = z.string().trim().min(1).max(300);
const yearSchema = z.number().int().min(1860).max(2100).nullable();
const genresSchema = z.array(z.string().trim().toLowerCase().min(1).max(60)).max(3);

export const newReleaseSchema = z.object({
  title: titleSchema,
  artist: titleSchema,
  kind: releaseKindSchema,
  year: yearSchema,
  genres: genresSchema,
  tracks: z.array(titleSchema).min(1).max(200),
});
export type NewRelease = z.input<typeof newReleaseSchema>;

export const editReleaseSchema = newReleaseSchema.omit({ tracks: true, artist: true }).partial();
export type EditRelease = z.input<typeof editReleaseSchema>;

export const adminTrackSchema = z.object({
  recordingId: z.uuid(),
  disc: z.number().int(),
  position: z.number().int(),
  title: z.string().nullable(),
  /** Records where the song is. */
  releases: z.number().int(),
});

export const adminReleaseSchema = z.object({
  id: z.uuid(),
  /** What opens its page: the Spotify id, or its own. */
  publicId: z.string(),
  title: z.string().nullable(),
  artist: z.string(),
  kind: releaseKindSchema,
  year: z.number().int().nullable(),
  genres: z.array(z.string()),
});
export type AdminRelease = z.infer<typeof adminReleaseSchema>;
export const adminReleaseDetailSchema = adminReleaseSchema.extend({
  tracks: z.array(adminTrackSchema),
});
export type AdminReleaseDetail = z.infer<typeof adminReleaseDetailSchema>;
export const adminReleasesSchema = z.object({ releases: z.array(adminReleaseSchema) });
export type AdminReleases = z.infer<typeof adminReleasesSchema>;

export const mergeRecordingsSchema = z
  .object({ keep: z.uuid(), remove: z.uuid() })
  .refine(({ keep, remove }) => keep !== remove, { path: ['remove'], message: 'Same song' });

/** A registered song, to choose which one is repeated. */
export const adminRecordingSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  artist: z.string(),
  releases: z.array(z.string()),
});
export type AdminRecording = z.infer<typeof adminRecordingSchema>;
export const adminRecordingsSchema = z.object({ recordings: z.array(adminRecordingSchema) });
export type AdminRecordings = z.infer<typeof adminRecordingsSchema>;
