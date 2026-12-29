import {
  bundleSchema,
  errorSchema,
  offlineSchema,
  resourceIdSchema,
  syncResponseSchema,
  syncSchema,
} from '@vynlist/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError, notFound } from '../../lib/app-error.js';
import type { Limiter } from '../../lib/limiter.js';
import type { Covers } from './covers.js';
import type { Synchronizer } from './service.js';

/** Rating a long record song by song has to fit: with a connection, each change goes alone. */
const SYNC_LIMIT = { name: 'sync', max: 120, seconds: 60 };
const DOWNLOAD_LIMIT = { name: 'download', max: 60, seconds: 60 };
/** The longest comments, in every change of one request. */
const BODY_LIMIT = 2 * 1024 * 1024;
const idParams = z.object({ id: resourceIdSchema });

/** Behind `requireUser`. */
export const syncRoutes: FastifyPluginAsyncZod<{
  synchronizer: Synchronizer;
  covers: Covers;
  limiter: Limiter;
}> = async (app, { synchronizer, covers, limiter }) => {
  app.post(
    '/sync',
    {
      bodyLimit: BODY_LIMIT,
      schema: {
        summary: 'Apply the changes of a device and bring what changed in its records',
        body: syncSchema,
        response: {
          200: syncResponseSchema,
          400: errorSchema,
          409: errorSchema,
          429: errorSchema,
        },
      },
    },
    async (request) => {
      const { user, body } = request;
      if (body.account !== user.username) {
        throw new AppError(409, 'other_account', 'Estos cambios son de otra cuenta.');
      }
      await limiter.use(SYNC_LIMIT, user.id);
      const results = await synchronizer.apply(user.id, body.changes);
      const saved = [];
      for (const id of new Set(body.saved)) {
        const bundle = await synchronizer.bundle(user.id, id);
        if (bundle) saved.push({ id, bundle });
      }
      return { results, saved };
    },
  );

  app.get(
    '/me/offline',
    {
      schema: {
        summary: 'Copies for a device: feed, own profile, followed ones and searches',
        response: { 200: offlineSchema, 429: errorSchema },
      },
    },
    async (request) => {
      await limiter.use(DOWNLOAD_LIMIT, request.user.id);
      return synchronizer.offline(request.user.id, request.user.username);
    },
  );

  app.get(
    '/resources/release/:id/bundle',
    {
      schema: {
        summary: 'A record to keep in a device',
        params: idParams,
        response: { 200: bundleSchema, 409: errorSchema, 429: errorSchema },
      },
    },
    async (request) => {
      await limiter.use(DOWNLOAD_LIMIT, request.user.id);
      const bundle = await synchronizer.bundle(request.user.id, request.params.id);
      if (bundle) return bundle;
      throw new AppError(
        409,
        'not_savable',
        'Este disco todavía no se puede guardar: MusicBrainz no lo conoce.',
      );
    },
  );

  app.get(
    '/resources/release/:id/cover',
    {
      schema: {
        summary: 'Cover of a record, from Cover Art Archive',
        params: idParams,
      },
    },
    async (request, reply) => {
      await limiter.use(DOWNLOAD_LIMIT, request.user.id);
      const mbid = await synchronizer.mbid(request.params.id);
      const cover = mbid ? await covers.ofRelease(mbid) : null;
      if (cover === null) throw notFound('Este disco no tiene portada.');
      if (!cover) {
        throw new AppError(
          503,
          'provider_down',
          'Cover Art Archive no responde. Probá en un rato.',
        );
      }
      return reply.type(cover.type).send(cover.body);
    },
  );
};
