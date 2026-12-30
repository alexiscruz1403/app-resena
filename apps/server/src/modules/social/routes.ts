import {
  cardsSchema,
  errorSchema,
  followersSchema,
  followResponseSchema,
  peopleQuerySchema,
  peopleSchema,
  usernameSchema,
} from '@vinlist/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Limiter } from '../../lib/limiter.js';
import type { Social } from './service.js';

const FOLLOW_LIMIT = { name: 'follow', max: 60, seconds: 60 };
const PEOPLE_LIMIT = { name: 'people', max: 60, seconds: 60 };
const params = z.object({ username: usernameSchema });
const errors = { 400: errorSchema, 404: errorSchema, 429: errorSchema };

/** Behind `requireUser`. */
export const socialRoutes: FastifyPluginAsyncZod<{ social: Social; limiter: Limiter }> = async (
  app,
  { social, limiter },
) => {
  app.get(
    '/users',
    {
      schema: {
        summary: 'People by name or username or, without a text, people to follow',
        querystring: peopleQuerySchema,
        response: { 200: peopleSchema, 429: errorSchema },
      },
    },
    async (request) => {
      await limiter.use(PEOPLE_LIMIT, request.user.id);
      return { people: await social.search(request.user.id, request.query.q) };
    },
  );

  app.put(
    '/following/:username',
    {
      schema: {
        summary: 'Follow, or ask to follow a private profile',
        params,
        response: { 200: followResponseSchema, ...errors },
      },
    },
    async (request) => {
      await limiter.use(FOLLOW_LIMIT, request.user.id);
      return { follow: await social.follow(request.user.id, request.params.username) };
    },
  );

  app.delete(
    '/following/:username',
    {
      schema: {
        summary: 'Stop following, or cancel the request',
        params,
        response: { 200: followResponseSchema, ...errors },
      },
    },
    async (request) => {
      await social.unfollow(request.user.id, request.params.username);
      return { follow: 'none' as const };
    },
  );

  app.get(
    '/follow-requests',
    { schema: { summary: 'Requests to answer', response: { 200: cardsSchema } } },
    async (request) => ({ people: await social.requests(request.user.id) }),
  );

  app.get(
    '/blocks',
    { schema: { summary: 'People this account blocked', response: { 200: cardsSchema } } },
    async (request) => ({ people: await social.blocked(request.user.id) }),
  );

  for (const which of ['followers', 'following'] as const) {
    app.get(
      `/profiles/:username/${which}`,
      {
        schema: {
          summary: which === 'followers' ? 'Who follows a person' : 'Who a person follows',
          params,
          response: { 200: followersSchema, 404: errorSchema },
        },
      },
      (request) => social.list(request.user.id, request.params.username, which),
    );
  }

  /** Those that only do something with a person and answer nothing. */
  const actions = [
    ['PUT', '/follow-requests/:username', 'Accept a request', 'accept'],
    ['DELETE', '/follow-requests/:username', 'Reject a request', 'reject'],
    ['DELETE', '/followers/:username', 'Remove a follower', 'removeFollower'],
    ['PUT', '/blocks/:username', 'Block a person', 'block'],
    ['DELETE', '/blocks/:username', 'Unblock a person', 'unblock'],
  ] as const;
  for (const [method, url, summary, action] of actions) {
    app.route({
      method,
      url,
      schema: { summary, params, response: { 204: z.null(), ...errors } },
      handler: async (request, reply) => {
        await social[action](request.user.id, request.params.username);
        return reply.code(204).send(null);
      },
    });
  }
};
