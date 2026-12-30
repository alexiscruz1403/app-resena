import {
  deleteAccountSchema,
  editMeSchema,
  errorSchema,
  type Me,
  meSchema,
  personCardSchema,
  PHOTO_MAX_BYTES,
  PHOTO_TYPES,
  profileSchema,
  usernameSchema,
} from '@vinlist/shared';
import { fromNodeHeaders } from 'better-auth/node';
import { eq } from 'drizzle-orm';
import type { FastifyError } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { appUser } from '../../db/schema.js';
import { AppError, notFound } from '../../lib/app-error.js';
import type { Limiter } from '../../lib/limiter.js';
import { passCookies } from '../../plugins/auth.js';
import type { Auth } from '../auth/auth.js';
import { type AccountDeletion, PASSWORD_LIMIT } from '../auth/deletion.js';
import { unavailable } from '../social/service.js';
import { ownData } from './data.js';
import { type Row, toMe } from './me.js';
import type { Photos } from './photos.js';
import type { Profiles } from './service.js';

const PHOTO_LIMIT = { name: 'photo', max: 10, seconds: 60 };
const EDIT_LIMIT = { name: 'edit-profile', max: 30, seconds: 60 };
/** The whole history of a person, each time. */
const DATA_LIMIT = { name: 'own-data', max: 5, seconds: 3600 };
/** By address: whoever opens a shared link has no session. */
const PUBLIC_LIMIT = { name: 'public-profile', max: 60, seconds: 60 };

/** Behind `requireUser`. */
export const profileRoutes: FastifyPluginAsyncZod<{
  db: Db;
  profiles: Profiles;
  photos: Photos;
  limiter: Limiter;
  auth: Auth;
  deletion: AccountDeletion;
  publicUrl: string;
}> = async (app, { db, profiles, photos, limiter, auth, deletion, publicUrl }) => {
  app.get(
    '/me',
    {
      config: { allowOldTerms: true },
      schema: { summary: 'Own account', response: { 200: meSchema, 401: errorSchema } },
    },
    async (request) => toMe(request.user as Row),
  );

  app.patch(
    '/me',
    {
      schema: {
        summary: 'Change the name, the description or the privacy',
        body: editMeSchema,
        response: {
          200: meSchema,
          400: errorSchema,
          401: errorSchema,
          409: errorSchema,
          429: errorSchema,
        },
      },
    },
    async (request) => {
      await limiter.use(EDIT_LIMIT, request.user.id);
      const { bio, ...changes } = request.body;
      return profiles.update(request.user.id, {
        ...changes,
        ...(bio !== undefined && { bio: bio || null }),
      });
    },
  );

  app.get(
    '/me/data',
    {
      // Whoever does not accept the new terms can still leave with everything.
      config: { allowOldTerms: true },
      schema: { summary: 'A copy of everything that is of this person, to download' },
    },
    async (request, reply) => {
      await limiter.use(DATA_LIMIT, request.user.id);
      const data = await ownData(db, photos, request.user.id, publicUrl);
      if (!data) throw notFound('Esta cuenta ya no existe.');
      return reply
        .type('application/json; charset=utf-8')
        .header(
          'Content-Disposition',
          `attachment; filename="vinlist-${request.user.username}.json"`,
        )
        .send(JSON.stringify(data, null, 2));
    },
  );

  app.delete(
    '/me',
    {
      config: { allowOldTerms: true },
      schema: {
        summary: 'Delete the account and everything in it. Asks for the password',
        body: deleteAccountSchema,
        response: {
          204: z.null(),
          400: errorSchema,
          401: errorSchema,
          403: errorSchema,
          429: errorSchema,
        },
      },
    },
    async (request, reply) => {
      await limiter.use(PASSWORD_LIMIT, request.user.id);
      await deletion.own(request.user, request.body.password);
      const { headers } = await auth.api.signOut({
        headers: fromNodeHeaders(request.headers),
        returnHeaders: true,
      });
      passCookies(reply, headers);
      return reply.code(204).send(null);
    },
  );

  /** Changes the row first, so a failure never leaves it pointing to a deleted file. */
  async function replacePhoto(id: string, image: string | null): Promise<Me> {
    const [before] = await db
      .select({ image: appUser.image })
      .from(appUser)
      .where(eq(appUser.id, id));
    const me = await profiles.update(id, { image });
    if (before?.image) await photos.remove(before.image);
    return me;
  }

  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser(
      [...PHOTO_TYPES],
      { parseAs: 'buffer', bodyLimit: PHOTO_MAX_BYTES },
      (_request, body, done) => done(null, body),
    );
    scope.put(
      '/me/photo',
      {
        bodyLimit: PHOTO_MAX_BYTES,
        schema: {
          summary: 'Upload the profile photo. The body is the image',
          consumes: [...PHOTO_TYPES],
        },
        errorHandler: (error: FastifyError) => {
          if (error.statusCode === 413) {
            throw new AppError(413, 'photo_too_big', 'La imagen pesa más de 5 MB.', {
              field: 'photo',
            });
          }
          if (error.statusCode === 415) {
            throw new AppError(
              415,
              'invalid_photo',
              'Ese archivo no sirve. Elegí una imagen JPG, PNG o WebP.',
              { field: 'photo' },
            );
          }
          throw error;
        },
      },
      async (request) => {
        await limiter.use(PHOTO_LIMIT, request.user.id);
        const original = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
        return replacePhoto(request.user.id, await photos.save(original));
      },
    );
  });

  app.delete(
    '/me/photo',
    { schema: { summary: 'Remove the profile photo', response: { 200: meSchema } } },
    (request) => replacePhoto(request.user.id, null),
  );

  app.get(
    '/photos/:name',
    { schema: { summary: 'A profile photo', params: z.object({ name: z.string().max(50) }) } },
    async (request, reply) => {
      const { name } = request.params;
      const photo = (await profiles.canOpenPhoto(request.user, name)) && (await photos.read(name));
      if (!photo) throw notFound('No encontramos esa foto.');
      return (
        reply
          // Another photo has another name.
          .header('Cache-Control', 'private, max-age=86400, immutable')
          .type('image/webp')
          .send(photo)
      );
    },
  );

  app.get(
    '/profiles/:username',
    {
      schema: {
        summary: 'A profile, or only its card when it is private or blocked',
        params: z.object({ username: usernameSchema }),
        response: { 200: profileSchema, 404: errorSchema },
      },
    },
    (request) => profiles.one(request.user.id, request.params.username),
  );
};

/** For whoever opens a shared link without a session. */
export const publicProfileRoutes: FastifyPluginAsyncZod<{
  profiles: Profiles;
  photos: Photos;
  limiter: Limiter;
}> = async (app, { profiles, photos, limiter }) => {
  app.addHook('onRequest', (request) => limiter.use(PUBLIC_LIMIT, request.ip));
  const params = z.object({ username: usernameSchema });

  app.get(
    '/public/profiles/:username',
    {
      schema: {
        summary: 'The card of a public profile, without a session',
        params,
        response: { 200: personCardSchema, 404: errorSchema, 429: errorSchema },
      },
    },
    async (request, reply) => {
      const found = await profiles.public(request.params.username);
      if (!found) throw unavailable();
      reply.header('Cache-Control', 'no-store');
      return found.card;
    },
  );

  app.get(
    '/public/profiles/:username/photo',
    { schema: { summary: 'The photo of a public profile, for the preview of its link', params } },
    async (request, reply) => {
      const found = await profiles.public(request.params.username);
      const photo = found?.image && (await photos.readJpeg(found.image));
      if (!photo) throw notFound('No encontramos esa foto.');
      return reply.header('Cache-Control', 'public, max-age=300').type('image/jpeg').send(photo);
    },
  );
};
