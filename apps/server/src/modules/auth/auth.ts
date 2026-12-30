import { createHmac } from 'node:crypto';
import { PASSWORD_MAX, PASSWORD_MIN } from '@vinlist/shared';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { emailOTP } from 'better-auth/plugins';
import type { BaseLogger } from 'pino';
import type { Db } from '../../db/client.js';
import { account, appUser, session, verification } from '../../db/schema.js';
import type { Env } from '../../env.js';
import type { Mailer } from '../../lib/mailer.js';
import { passwordChangedEmail, resetEmail } from './emails.js';

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;
export const CODE_SECONDS = 15 * MINUTE;
const RESET_SECONDS = 30 * MINUTE;
const NOTICE_SECONDS = DAY;

interface Person {
  email: string;
  name: string;
  username: string;
}

export function notifyPasswordChange(mailer: Mailer, publicUrl: string, person: Person): void {
  mailer.send(
    'password-changed',
    person.email,
    passwordChangedEmail(
      person.name,
      person.username,
      new Date(),
      new URL('/forgot-password', publicUrl).href,
    ),
    NOTICE_SECONDS,
  );
}

/**
 * Better Auth handles passwords, sessions and codes. Its own routes are not published: ours call
 * `auth.api`, so there is one shape for the errors and nothing open that the app does not use.
 */
export function createAuth({
  db,
  env,
  mailer,
  log,
}: {
  db: Db;
  env: Env;
  mailer: Mailer;
  log: Pick<BaseLogger, 'error'>;
}) {
  return betterAuth({
    baseURL: env.PUBLIC_URL,
    secret: env.BETTER_AUTH_SECRET,
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: { user: appUser, session, account, verification },
      transaction: true,
    }),
    user: {
      additionalFields: {
        username: { type: 'string', required: true, input: false },
        bio: { type: 'string', required: false, input: false },
        isPublic: { type: 'boolean', required: true, input: false },
        role: { type: ['user', 'admin'], required: true, input: false },
        termsVersion: { type: 'string', required: true, input: false },
        termsAcceptedAt: { type: 'date', required: true, input: false },
      },
    },
    session: { expiresIn: 30 * DAY, updateAge: DAY },
    emailAndPassword: {
      enabled: true,
      // The registration is ours: it has to check the places and the invitation at once.
      disableSignUp: true,
      requireEmailVerification: true,
      minPasswordLength: PASSWORD_MIN,
      maxPasswordLength: PASSWORD_MAX,
      resetPasswordTokenExpiresIn: RESET_SECONDS,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        const { name, username, email } = user as unknown as Person;
        // After the #, the token never reaches a server nor its logs.
        const url = `${new URL('/reset-password', env.PUBLIC_URL).href}#${token}`;
        mailer.send('password-reset', email, resetEmail(name, username, url), RESET_SECONDS);
      },
      onPasswordReset: async ({ user }) =>
        notifyPasswordChange(mailer, env.PUBLIC_URL, user as unknown as Person),
    },
    emailVerification: { autoSignInAfterVerification: true },
    verification: { storeIdentifier: 'hashed' },
    plugins: [
      emailOTP({
        expiresIn: CODE_SECONDS,
        allowedAttempts: 5,
        // A plain hash of 6 numbers can be reversed by trying them all.
        storeOTP: {
          hash: async (code) =>
            createHmac('sha256', env.BETTER_AUTH_SECRET).update(code).digest('hex'),
        },
        // The code is created with createVerificationOTP and sent from our routes.
        sendVerificationOTP: async () => {},
      }),
    ],
    advanced: {
      cookiePrefix: 'vinlist',
      useSecureCookies: env.PUBLIC_URL.startsWith('https:'),
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax' },
      database: { generateId: false },
      // The sessions do not need to store it.
      ipAddress: { disableIpTracking: true },
    },
    // Ours count in Redis (lib/limiter.ts).
    rateLimit: { enabled: false },
    telemetry: { enabled: false },
    logger: {
      level: 'error',
      // Only the message: the rest could have personal data.
      log: (_level, message) => log.error({ source: 'better-auth' }, message),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
