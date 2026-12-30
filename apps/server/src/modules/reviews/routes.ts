import {
  commentSchema,
  currentReleaseSchema,
  deleteReviewSchema,
  errorSchema,
  type ErrorResponse,
  likesSchema,
  newCommentSchema,
  ownArtistSchema,
  ownReleaseSchema,
  resourceIdSchema,
  resourceReviewsSchema,
  type ReviewConflict,
  reviewConflictSchema,
  reviewKindSchema,
  reviewListQuerySchema,
  reviewListSchema,
  reviewPageSchema,
  savedReviewSchema,
  saveReviewSchema,
  usernameSchema,
} from '@vynlist/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Limiter } from '../../lib/limiter.js';
import { ProviderDown } from '../catalog/providers/provider.js';
import type { ReviewReader } from './reader.js';
import { type Reviews, VersionConflict } from './service.js';

/** Rating a long record song by song has to fit. */
const SAVE_LIMIT = { name: 'review', max: 120, seconds: 60 };
const LIKE_LIMIT = { name: 'like', max: 120, seconds: 60 };
const COMMENT_LIMIT = { name: 'comment', max: 20, seconds: 60 };
const idParams = z.object({ id: resourceIdSchema });
const reviewParams = z.object({ id: z.uuid() });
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
  reader: ReviewReader;
  limiter: Limiter;
}> = async (app, { reviews, reader, limiter }) => {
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
    '/me/current',
    {
      schema: {
        summary: 'The record to go on rating: the last half rated one, or the last rated one',
        response: { 200: currentReleaseSchema },
      },
    },
    (request) => reader.current(request.user.id),
  );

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
        summary: 'A review with everything it shows and its comments',
        params: reviewParams,
        response: { 200: reviewPageSchema, 404: errorSchema },
      },
    },
    (request) => reader.one(request.user.id, request.params.id),
  );

  app.get(
    '/feed',
    {
      schema: {
        summary: 'Reviews of the people this account follows, ten at a time',
        querystring: reviewListQuerySchema,
        response: { 200: reviewListSchema, 400: errorSchema },
      },
    },
    (request) => reader.feed(request.user.id, request.query.after),
  );

  app.get(
    '/profiles/:username/reviews',
    {
      schema: {
        summary: 'Reviews of a person, ten at a time',
        params: z.object({ username: usernameSchema }),
        querystring: reviewListQuerySchema,
        response: { 200: reviewListSchema, 400: errorSchema, 404: errorSchema },
      },
    },
    (request) => reader.history(request.user.id, request.params.username, request.query.after),
  );

  app.get(
    '/resources/:kind/:id/reviews',
    {
      schema: {
        summary: 'Average of a record or an artist, and its reviews with more likes',
        params: z.object({ kind: z.enum(['release', 'artist']), id: resourceIdSchema }),
        response: { 200: resourceReviewsSchema, ...errors },
      },
    },
    (request) => reader.ofResource(request.user.id, request.params.kind, request.params.id),
  );

  const likeSchema = {
    params: reviewParams,
    response: { 200: likesSchema, 400: errorSchema, 404: errorSchema, 429: errorSchema },
  };
  app.put(
    '/reviews/:id/like',
    { schema: { summary: 'Like a review of another person', ...likeSchema } },
    async (request) => {
      await limiter.use(LIKE_LIMIT, request.user.id);
      return reader.like(request.user.id, request.params.id);
    },
  );
  app.delete(
    '/reviews/:id/like',
    { schema: { summary: 'Take a like back', ...likeSchema } },
    async (request) => {
      await limiter.use(LIKE_LIMIT, request.user.id);
      return reader.unlike(request.user.id, request.params.id);
    },
  );

  const commentErrors = { 400: errorSchema, 404: errorSchema, 429: errorSchema };
  app.post(
    '/reviews/:id/comments',
    {
      schema: {
        summary: 'Comment a review',
        params: reviewParams,
        body: newCommentSchema,
        response: { 201: commentSchema, ...commentErrors },
      },
    },
    async (request, reply) => {
      await limiter.use(COMMENT_LIMIT, request.user.id);
      const { user, params, body } = request;
      return reply.code(201).send(await reader.comment(user.id, params.id, body.body));
    },
  );
  app.patch(
    '/comments/:id',
    {
      schema: {
        summary: 'Change an own comment',
        params: reviewParams,
        body: newCommentSchema,
        response: { 200: commentSchema, ...commentErrors },
      },
    },
    async (request) => {
      await limiter.use(COMMENT_LIMIT, request.user.id);
      return reader.editComment(request.user.id, request.params.id, request.body.body);
    },
  );
  app.delete(
    '/comments/:id',
    {
      schema: {
        summary: 'Delete an own comment, for good',
        params: reviewParams,
        response: { 204: z.null(), 400: errorSchema },
      },
    },
    async (request, reply) => {
      await reader.deleteComment(request.user.id, request.params.id);
      return reply.code(204).send(null);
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
