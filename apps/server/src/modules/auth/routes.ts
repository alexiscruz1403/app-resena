import {
  acceptTermsSchema,
  changePasswordSchema,
  confirmEmailSchema,
  emailBodySchema,
  errorSchema,
  invitationStatusSchema,
  pendingSchema,
  registerSchema,
  registrationStatusSchema,
  resetPasswordSchema,
  sessionSchema,
  signInResponseSchema,
  signInSchema,
  TERMS_VERSION,
  tokenSchema,
} from '@vinlist/shared';
import { isAPIError } from 'better-auth/api';
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from '../../lib/app-error.js';
import type { Limit, Limiter } from '../../lib/limiter.js';
import type { Mailer } from '../../lib/mailer.js';
import { passCookies } from '../../plugins/auth.js';
import { type Row, toMe } from '../profiles/me.js';
import { type Accounts, PENDING_HOURS, type PendingUser } from './accounts.js';
import { type Auth, CODE_SECONDS, notifyPasswordChange } from './auth.js';
import { PASSWORD_LIMIT } from './deletion.js';
import { codeEmail } from './emails.js';

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;
const PENDING_COOKIE = 'vinlist_pending';

const limits = {
  signIn: { name: 'sign-in', max: 5, seconds: MINUTE },
  signInIp: { name: 'sign-in-ip', max: 20, seconds: MINUTE },
  register: { name: 'register', max: 10, seconds: MINUTE },
  invitation: { name: 'invitation', max: 30, seconds: MINUTE },
  code: { name: 'code', max: 1, seconds: MINUTE },
  codesPerDay: { name: 'codes-per-day', max: 15, seconds: DAY },
  confirm: { name: 'confirm', max: 10, seconds: MINUTE },
  reset: { name: 'reset', max: 1, seconds: MINUTE },
  resetsPerDay: { name: 'resets-per-day', max: 10, seconds: DAY },
  resetIp: { name: 'reset-ip', max: 10, seconds: MINUTE },
  newPassword: { name: 'new-password', max: 10, seconds: MINUTE },
  password: PASSWORD_LIMIT,
} satisfies Record<string, Limit>;

const codeOf = (error: unknown) => (isAPIError(error) ? error.body?.code : undefined);
const empty = z.null();
const errors = { 400: errorSchema, 401: errorSchema, 429: errorSchema };

export const authRoutes: FastifyPluginAsyncZod<{
  auth: Auth;
  accounts: Accounts;
  limiter: Limiter;
  mailer: Mailer;
  publicUrl: string;
}> = async (app, { auth, accounts, limiter, mailer, publicUrl }) => {
  app.addHook('onRequest', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
  });

  const cookieAttributes = `Path=/api/auth; HttpOnly; SameSite=Lax${publicUrl.startsWith('https:') ? '; Secure' : ''}`;
  const setPending = (reply: FastifyReply, token: string) =>
    reply.header(
      'Set-Cookie',
      `${PENDING_COOKIE}=${token}; Max-Age=${PENDING_HOURS * 60 * MINUTE}; ${cookieAttributes}`,
    );
  const clearPending = (reply: FastifyReply) =>
    reply.header('Set-Cookie', `${PENDING_COOKIE}=; Max-Age=0; ${cookieAttributes}`);
  const pendingUser = (request: FastifyRequest) =>
    accounts.pendingUser(
      new RegExp(`(?:^|;\\s*)${PENDING_COOKIE}=([\\w-]+)`).exec(request.headers.cookie ?? '')?.[1],
    );

  /** Creating another code cancels the one before. */
  async function sendCode(user: PendingUser): Promise<void> {
    const code = await auth.api.createVerificationOTP({
      body: { email: user.email, type: 'email-verification' },
    });
    mailer.send('code', user.email, codeEmail(user.name, code), CODE_SECONDS);
  }
  const pendingData = async (user: PendingUser) => ({
    email: user.email,
    resendIn: await limiter.wait(limits.code, user.id),
  });

  app.get(
    '/registration',
    {
      schema: {
        summary: 'Whether anyone can create an account',
        response: { 200: registrationStatusSchema },
      },
    },
    () => accounts.registrationStatus(),
  );

  app.get(
    '/invitations/:token',
    {
      schema: {
        summary: 'Whether an invitation works, and if not, why',
        params: z.object({ token: z.string().max(200) }),
        response: { 200: invitationStatusSchema, 429: errorSchema },
      },
    },
    async (request) => {
      await limiter.use(limits.invitation, request.ip);
      const token = tokenSchema.safeParse(request.params.token);
      return { status: token.success ? await accounts.invitationStatus(token.data) : 'unknown' };
    },
  );

  app.post(
    '/auth/register',
    {
      schema: {
        summary: 'Create an account, still without a confirmed email',
        body: registerSchema,
        response: { 201: pendingSchema, ...errors, 403: errorSchema, 409: errorSchema },
      },
    },
    async (request, reply) => {
      await limiter.use(limits.register, request.ip);
      const { user, token } = await accounts.register(request.body);
      await limiter.use(limits.code, user.id);
      await limiter.use(limits.codesPerDay, user.id);
      await sendCode(user);
      setPending(reply, token);
      return reply.code(201).send(await pendingData(user));
    },
  );

  app.get(
    '/auth/session',
    {
      schema: {
        summary: 'Who signed in on this browser, if anyone',
        response: { 200: sessionSchema },
      },
    },
    async (request, reply) => {
      const { headers, response } = await auth.api.getSession({
        headers: fromNodeHeaders(request.headers),
        returnHeaders: true,
      });
      passCookies(reply, headers);
      return { me: response && toMe(response.user as Row) };
    },
  );

  app.get(
    '/auth/pending',
    {
      schema: {
        summary: 'The registration this browser has to confirm',
        response: { 200: pendingSchema, 401: errorSchema },
      },
    },
    async (request) => pendingData(await pendingUser(request)),
  );

  app.post(
    '/auth/confirm-email',
    {
      schema: {
        summary: 'Confirm the email with the code, and sign in',
        body: confirmEmailSchema,
        response: { 204: empty, ...errors },
      },
    },
    async (request, reply) => {
      const user = await pendingUser(request);
      await limiter.use(limits.confirm, user.id);
      try {
        const { headers } = await auth.api.verifyEmailOTP({
          body: { email: user.email, otp: request.body.code },
          headers: fromNodeHeaders(request.headers),
          returnHeaders: true,
        });
        await accounts.confirmed(user.id);
        passCookies(reply, headers);
      } catch (error) {
        const message = {
          OTP_EXPIRED: 'Ese código venció. Pedí otro.',
          TOO_MANY_ATTEMPTS: 'Fueron demasiados intentos con ese código. Pedí otro.',
          INVALID_OTP: 'Ese código no es correcto. Revisalo o pedí otro.',
        }[codeOf(error) ?? ''];
        if (!message) throw error;
        throw new AppError(400, 'wrong_code', message, { field: 'code' });
      }
      clearPending(reply);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/auth/resend-code',
    {
      schema: {
        summary: 'Send another code. The one before stops working',
        response: { 200: pendingSchema, ...errors },
      },
    },
    async (request) => {
      const user = await pendingUser(request);
      await limiter.use(limits.code, user.id);
      await limiter.use(limits.codesPerDay, user.id);
      await sendCode(user);
      return pendingData(user);
    },
  );

  app.post(
    '/auth/correct-email',
    {
      schema: {
        summary: 'Change the email that is not confirmed yet, and send a code to the new one',
        body: emailBodySchema,
        response: { 200: pendingSchema, ...errors, 409: errorSchema },
      },
    },
    async (request) => {
      const user = await pendingUser(request);
      await limiter.use(limits.code, user.id);
      await limiter.use(limits.codesPerDay, user.id);
      const corrected = await accounts.correctEmail(user, request.body.email);
      await sendCode(corrected);
      return pendingData(corrected);
    },
  );

  app.post(
    '/auth/sign-in',
    {
      schema: {
        summary: 'Sign in',
        body: signInSchema,
        response: { 200: signInResponseSchema, ...errors },
      },
    },
    async (request, reply) => {
      const { email, password } = request.body;
      await limiter.use(limits.signInIp, request.ip);
      await limiter.use(limits.signIn, `${email} ${request.ip}`);
      try {
        const { headers } = await auth.api.signInEmail({
          body: { email, password },
          headers: fromNodeHeaders(request.headers),
          returnHeaders: true,
        });
        passCookies(reply, headers);
        return { status: 'signed_in' as const };
      } catch (error) {
        const code = codeOf(error);
        // It only gets here with the right password.
        const pending =
          code === 'EMAIL_NOT_VERIFIED' ? await accounts.resumePending(email) : undefined;
        if (pending) {
          setPending(reply, pending.token);
          if ((await limiter.wait(limits.code, pending.user.id)) === 0) {
            await limiter.use(limits.code, pending.user.id);
            await limiter.use(limits.codesPerDay, pending.user.id);
            await sendCode(pending.user);
          }
          return { status: 'unconfirmed' as const };
        }
        if (code !== 'INVALID_EMAIL_OR_PASSWORD') throw error;
        throw new AppError(
          401,
          'wrong_credentials',
          'El email o la contraseña no coinciden. Revisá los dos.',
          { field: 'password' },
        );
      }
    },
  );

  app.post(
    '/auth/sign-out',
    { schema: { summary: 'Sign out', response: { 204: empty } } },
    async (request, reply) => {
      const { headers } = await auth.api.signOut({
        headers: fromNodeHeaders(request.headers),
        returnHeaders: true,
      });
      passCookies(reply, headers);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/auth/forgot-password',
    {
      schema: {
        summary: 'Send a link to choose another password',
        body: emailBodySchema,
        response: { 204: empty, 400: errorSchema, 429: errorSchema },
      },
    },
    async (request, reply) => {
      const { email } = request.body;
      await limiter.use(limits.resetIp, request.ip);
      await limiter.use(limits.reset, email);
      await limiter.use(limits.resetsPerDay, email);
      // Not awaited: the answer and its time are the same whether the account exists or not.
      accounts
        .cancelResets(email)
        .then(() => auth.api.requestPasswordReset({ body: { email } }))
        .catch((error: unknown) => request.log.error({ err: error }, 'password reset failed'));
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/auth/reset-password',
    {
      schema: {
        summary: 'Choose another password with the link. Closes every session',
        body: resetPasswordSchema,
        response: { 204: empty, 400: errorSchema, 429: errorSchema },
      },
    },
    async (request, reply) => {
      await limiter.use(limits.newPassword, request.ip);
      const { token, password } = request.body;
      try {
        await auth.api.resetPassword({ body: { token, newPassword: password } });
      } catch (error) {
        if (codeOf(error) !== 'INVALID_TOKEN') throw error;
        throw new AppError(
          400,
          'invalid_link',
          'Este enlace venció, ya se usó o pediste otro después.',
        );
      }
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/auth/change-password',
    {
      onRequest: app.requireUser,
      schema: {
        summary: 'Change the password. Closes the other sessions',
        body: changePasswordSchema,
        response: { 204: empty, ...errors },
      },
    },
    async (request, reply) => {
      const { currentPassword, newPassword } = request.body;
      await limiter.use(limits.password, request.user.id);
      try {
        const { headers } = await auth.api.changePassword({
          body: { currentPassword, newPassword, revokeOtherSessions: true },
          headers: fromNodeHeaders(request.headers),
          returnHeaders: true,
        });
        passCookies(reply, headers);
      } catch (error) {
        if (codeOf(error) !== 'INVALID_PASSWORD') throw error;
        throw new AppError(
          400,
          'wrong_password',
          'No es tu contraseña actual. Escribila de nuevo.',
          { field: 'currentPassword' },
        );
      }
      notifyPasswordChange(mailer, publicUrl, request.user);
      return reply.code(204).send(null);
    },
  );

  app.post(
    '/auth/accept-terms',
    {
      onRequest: app.requireUser,
      config: { allowOldTerms: true },
      schema: {
        summary: 'Accept the current terms',
        body: acceptTermsSchema,
        response: { 204: empty, 401: errorSchema, 409: errorSchema },
      },
    },
    async (request, reply) => {
      if (request.body.termsVersion !== TERMS_VERSION) {
        throw new AppError(409, 'terms_changed', 'Los términos cambiaron. Recargá la página.');
      }
      await accounts.acceptTerms(request.user.id);
      return reply.code(204).send(null);
    },
  );
};
