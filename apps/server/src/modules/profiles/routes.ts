import {
  editMeSchema,
  errorSchema,
  type Me,
  meSchema,
  PHOTO_MAX_BYTES,
  PHOTO_TYPES,
  profileSchema,
  TERMS_VERSION,
  usernameSchema,
} from '@vynlist/shared';
import { and, eq } from 'drizzle-orm';
import type { FastifyError } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { appUser } from '../../db/schema.js';
import { AppError, notFound } from '../../lib/app-error.js';
import type { Limiter } from '../../lib/limiter.js';
import type { Photos } from './photos.js';
import { canSee } from './visibility.js';

const PHOTO_LIMIT = { name: 'photo', max: 10, seconds: 60 };
const photoUrl = (name: string | null | undefined) => (name ? `/api/photos/${name}` : null);

type Row = Pick<
  typeof appUser.$inferSelect,
  'username' | 'name' | 'email' | 'isPublic' | 'role' | 'termsVersion'
> & { bio?: string | null; image?: string | null };

const toMe = (user: Row): Me => ({
  username: user.username,
  name: user.name,
  bio: user.bio ?? null,
  photo: photoUrl(user.image),
  email: user.email,
  isPublic: user.isPublic,
  role: user.role,
  termsAccepted: user.termsVersion === TERMS_VERSION,
});

/** Behind `requireUser`. */
export const profileRoutes: FastifyPluginAsyncZod<{
  db: Db;
  photos: Photos;
  limiter: Limiter;
}> = async (app, { db, photos, limiter }) => {
  const update = async (id: string, changes: Partial<typeof appUser.$inferInsert>) => {
    const [user] = await db
      .update(appUser)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(appUser.id, id))
      .returning();
    return toMe(user!);
  };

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
        response: { 200: meSchema, 400: errorSchema, 401: errorSchema },
      },
    },
    (request) => {
      const { bio, ...changes } = request.body;
      return update(request.user.id, {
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
    const me = await update(id, { image });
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
      const photo = await photos.read(request.params.name);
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
        summary: 'A profile, or only its card when it is private',
        params: z.object({ username: usernameSchema }),
        response: { 200: profileSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const { username } = request.params;
      const card = { username: appUser.username, name: appUser.name, image: appUser.image };
      const byName = and(eq(appUser.username, username), eq(appUser.emailVerified, true));
      const [full] = await db
        .select({ ...card, id: appUser.id, bio: appUser.bio, isPublic: appUser.isPublic })
        .from(appUser)
        .where(and(byName, canSee(request.user.id)));
      if (full) {
        return {
          access: 'full' as const,
          username: full.username,
          name: full.name,
          photo: photoUrl(full.image),
          bio: full.bio,
          isPublic: full.isPublic,
          isMe: full.id === request.user.id,
        };
      }
      const [limited] = await db.select(card).from(appUser).where(byName);
      if (!limited) throw notFound('Este perfil no está disponible.');
      return {
        access: 'limited' as const,
        username: limited.username,
        name: limited.name,
        photo: photoUrl(limited.image),
      };
    },
  );
};
