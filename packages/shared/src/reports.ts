import { z } from 'zod';
import { usernameSchema } from './account.js';
import { REPORT_DETAILS_MAX, REPORT_REASONS } from './limits.js';
import { reviewKindSchema } from './reviews.js';

export const reportKindSchema = z.enum(['review', 'comment', 'profile']);
export type ReportKind = z.infer<typeof reportKindSchema>;
export const reportReasonSchema = z.enum([...REPORT_REASONS.profile, 'disrespect', 'copied']);
export type ReportReason = z.infer<typeof reportReasonSchema>;

const details = z
  .string()
  .trim()
  .max(REPORT_DETAILS_MAX)
  .default('')
  .transform((text) => text || null);

export const newReportSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('review'),
    id: z.uuid(),
    reason: z.enum(REPORT_REASONS.review),
    details,
  }),
  z.object({
    kind: z.literal('comment'),
    id: z.uuid(),
    reason: z.enum(REPORT_REASONS.comment),
    details,
  }),
  z.object({
    kind: z.literal('profile'),
    /** Its username. */
    id: usernameSchema,
    reason: z.enum(REPORT_REASONS.profile),
    details,
  }),
]);
export type NewReport = z.input<typeof newReportSchema>;
export type NewReportData = z.output<typeof newReportSchema>;

/** Never says whether there was a report (OCU-3). */
export const hiddenContentSchema = z.object({
  kind: reportKindSchema,
  /** Of the review or the comment. Null for the profile. */
  id: z.uuid().nullable(),
  text: z.string().nullable(),
  reason: z.string(),
  hiddenAt: z.iso.datetime(),
  /** The review, or the one that was commented. Null for the profile, and without access to it. */
  review: z
    .object({
      id: z.uuid(),
      kind: reviewKindSchema,
      author: z.string(),
      title: z.string().nullable(),
    })
    .nullable(),
});
export type HiddenContent = z.infer<typeof hiddenContentSchema>;
export const hiddenListSchema = z.object({ items: z.array(hiddenContentSchema) });
export type HiddenList = z.infer<typeof hiddenListSchema>;
