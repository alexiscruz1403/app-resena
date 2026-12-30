import { z } from 'zod';
import {
  BIO_MAX,
  EMAIL_MAX,
  NAME_MAX,
  PASSWORD_MAX,
  PASSWORD_MIN,
  USERNAME_PATTERN,
} from './limits.js';

export const usernameSchema = z.string().regex(USERNAME_PATTERN);
export const nameSchema = z.string().trim().min(1).max(NAME_MAX);
/** Lowercase, so two accounts never differ only in that. */
export const emailSchema = z.string().trim().toLowerCase().max(EMAIL_MAX).pipe(z.email());
export const newPasswordSchema = z.string().min(PASSWORD_MIN).max(PASSWORD_MAX);
const currentPasswordSchema = z.string().min(1).max(PASSWORD_MAX);
export const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{20,64}$/);

export const registerSchema = z.object({
  /** Missing when the registration is open. */
  invitation: tokenSchema.optional(),
  name: nameSchema,
  username: usernameSchema,
  email: emailSchema,
  password: newPasswordSchema,
  /** The version the person had on the screen. */
  termsVersion: z.string().max(20),
});
export type RegisterBody = z.input<typeof registerSchema>;

export const signInSchema = z.object({ email: emailSchema, password: currentPasswordSchema });
export const emailBodySchema = z.object({ email: emailSchema });
export const confirmEmailSchema = z.object({ code: z.string().regex(/^\d{6}$/) });
export const changePasswordSchema = z
  .object({ currentPassword: currentPasswordSchema, newPassword: newPasswordSchema })
  .refine(({ currentPassword, newPassword }) => currentPassword !== newPassword, {
    path: ['newPassword'],
    message: 'Es igual a la actual. Elegí otra.',
  });
export const resetPasswordSchema = z.object({ token: tokenSchema, password: newPasswordSchema });
/** Asked again: an open session is not enough to delete everything. */
export const deleteAccountSchema = z.object({ password: currentPasswordSchema });
export const acceptTermsSchema = z.object({ termsVersion: z.string().max(20) });

/** Someone who registered and still has to write the code of the email. */
export const pendingSchema = z.object({
  email: z.string(),
  /** Seconds left to be able to ask for another code. */
  resendIn: z.number().int(),
});
export type Pending = z.infer<typeof pendingSchema>;

export const signInResponseSchema = z.object({ status: z.enum(['signed_in', 'unconfirmed']) });
export type SignInResponse = z.infer<typeof signInResponseSchema>;

export const invitationStatusSchema = z.object({
  status: z.enum(['ok', 'expired', 'used', 'revoked', 'unknown']),
});
export type InvitationStatus = z.infer<typeof invitationStatusSchema>;

/** Without an invitation. `full`: every place is taken. */
export const registrationStatusSchema = z.object({ open: z.boolean(), full: z.boolean() });
export type RegistrationStatus = z.infer<typeof registrationStatusSchema>;

export const meSchema = z.object({
  username: z.string(),
  name: z.string(),
  bio: z.string().nullable(),
  photo: z.string().nullable(),
  email: z.string(),
  isPublic: z.boolean(),
  role: z.enum(['user', 'admin']),
  /** False when the terms changed since the last time (LEG-7). */
  termsAccepted: z.boolean(),
});
export type Me = z.infer<typeof meSchema>;

/** Null for a visitor, so opening the app without a session is not an error. */
export const sessionSchema = z.object({ me: meSchema.nullable() });
export type SessionResponse = z.infer<typeof sessionSchema>;

export const editMeSchema = z
  .object({
    name: nameSchema,
    bio: z.string().trim().max(BIO_MAX),
    isPublic: z.boolean(),
  })
  .partial();
export type EditMe = z.input<typeof editMeSchema>;
