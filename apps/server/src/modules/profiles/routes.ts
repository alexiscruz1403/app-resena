import {
  editMeSchema,
  errorSchema,
  type Me,
  meSchema,
  personCardSchema,
  PHOTO_MAX_BYTES,
  PHOTO_TYPES,
  profileSchema,
  usernameSchema,
} from '@vynlist/shared';
import { eq } from 'drizzle-orm';
import type { FastifyError } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { appUser } from '../../db/schema.js';
import { AppError, notFound } from '../../lib/app-error.js';
import type { Limiter } from '../../lib/limiter.js';
import { unavailable } from '../social/service.js';
import { type Row, toMe } from './me.js';
import type { Photos } from './photos.js';
import type { Profiles } from './service.js';

const PHOTO_LIMIT = { name: 'photo', max: 10, seconds: 60 };

/** Behind `requireUser`. */
export const profileRoutes: FastifyPluginAsyncZod<{
  db: Db;
  profiles: Profiles;
  photos: Photos;
  limiter: Limiter;
}> = async (app, { db, profiles, photos, limiter }) => {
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
        response: { 200: meSchema, 400: errorSchema, 401: errorSchema, 409: errorSchema },
      },
    },
    (request) => {
      const { bio, ...changes } = request.body;
      return profiles.update(request.user.id, {
        ...changes,
        ...(bio !== undefined && { bio: bio || null }),
      });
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
}> = async (app, { profiles, photos }) => {
  const params = z.object({ username: usernameSchema });

  app.get(
    '/public/profiles/:username',
    {
      schema: {
        summary: 'The card of a public profile, without a session',
        params,
        response: { 200: personCardSchema, 404: errorSchema },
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
