import {
  deleteReviewSchema,
  errorSchema,
  type ErrorResponse,
  ownArtistSchema,
  ownReleaseSchema,
  resourceIdSchema,
  type ReviewConflict,
  reviewConflictSchema,
  reviewKindSchema,
  reviewSchema,
  savedReviewSchema,
  saveReviewSchema,
} from '@vynlist/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { notFound } from '../../lib/app-error.js';
import type { Limiter } from '../../lib/limiter.js';
import { ProviderDown } from '../catalog/providers/provider.js';
import { type Reviews, VersionConflict } from './service.js';

/** Rating a long record song by song has to fit. */
const SAVE_LIMIT = { name: 'review', max: 120, seconds: 60 };
const idParams = z.object({ id: resourceIdSchema });
const targetParams = z.object({ kind: reviewKindSchema, id: resourceIdSchema });
const errors = { 404: errorSchema, 503: errorSchema };
const changeErrors = {
  400: errorSchema,
  409: reviewConflictSchema,
  429: errorSchema,
  ...errors,
};

/** Behind `requireUser`. */
export const reviewRoutes: FastifyPluginAsyncZod<{
  reviews: Reviews;
  limiter: Limiter;
}> = async (app, { reviews, limiter }) => {
  app.addHook('onSend', async (_request, reply) => {
    reply.header('Cache-Control', 'no-store');
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof VersionConflict) {
      return reply.code(409).send({
        error: 'version_conflict',
        message: 'Cambiaste esta reseña en otro lado.',
        current: error.current,
        sent: error.sent,
      } satisfies ReviewConflict);
    }
    if (!(error instanceof ProviderDown)) throw error;
    return reply.code(503).send({
      error: 'provider_down',
      message: 'Spotify no responde. Probá de nuevo en un rato.',
    } satisfies ErrorResponse);
  });

  app.get(
    '/reviews/release/:id',
    {
      schema: {
        summary: 'Own scores and comments in a record and its songs',
        params: idParams,
        response: { 200: ownReleaseSchema, ...errors },
      },
    },
    (request) => reviews.release(request.user.id, request.params.id),
  );

  app.get(
    '/reviews/artist/:id',
    {
      schema: {
        summary: 'Own score and comment of an artist',
        params: idParams,
        response: { 200: ownArtistSchema },
      },
    },
    (request) => reviews.artist(request.user.id, request.params.id),
  );

  app.get(
    '/reviews/:id',
    {
      schema: {
        summary: 'A review with everything it shows',
        params: z.object({ id: z.uuid() }),
        response: { 200: reviewSchema, 404: errorSchema },
      },
    },
    async (request) => {
      const review = await reviews.one(request.user.id, request.params.id);
      if (!review) throw notFound('Esta reseña no está disponible.');
      return review;
    },
  );

  app.put(
    '/reviews/:kind/:id',
    {
      schema: {
        summary: 'Create or change an own review',
        params: targetParams,
        body: saveReviewSchema,
        response: { 200: savedReviewSchema, ...changeErrors },
      },
    },
    async (request) => {
      await limiter.use(SAVE_LIMIT, request.user.id);
      const { kind, id } = request.params;
      return reviews.save(request.user.id, kind, id, request.body);
    },
  );

  app.delete(
    '/reviews/:kind/:id',
    {
      schema: {
        summary: 'Delete an own review',
        params: targetParams,
        querystring: deleteReviewSchema,
        response: { 200: savedReviewSchema, ...changeErrors },
      },
    },
    async (request) => {
      await limiter.use(SAVE_LIMIT, request.user.id);
      const { kind, id } = request.params;
      return reviews.remove(request.user.id, kind, id, request.query);
    },
  );
};
