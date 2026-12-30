import {
  artistSchema,
  searchResponseSchema,
  searchQuerySchema,
  discographySchema,
  releaseSchema,
  errorSchema,
  type ErrorResponse,
  releaseKindSchema,
  resourceIdSchema,
} from '@vinlist/shared';
import type { FastifyReply } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Limiter } from '../../lib/limiter.js';
import { ProviderDown } from './providers/provider.js';
import type { Catalog, CatalogResult } from './service.js';

/** Each search can cost a request to Spotify, whose quota is shared. */
const SEARCH_LIMIT = { name: 'search', max: 60, seconds: 60 };
/** What is not in Redis also costs requests to Spotify: a discography, several. */
const DETAIL_LIMIT = { name: 'detail', max: 120, seconds: 60 };
const errors = { 404: errorSchema, 429: errorSchema, 503: errorSchema };
const idParams = z.object({ id: resourceIdSchema });

/** Behind `requireUser`. */
export const catalogRoutes: FastifyPluginAsyncZod<{
  catalog: Catalog;
  limiter: Limiter;
}> = async (app, { catalog, limiter }) => {
  // The parent handler answers everything else.
  app.setErrorHandler((error, _request, reply) => {
    if (!(error instanceof ProviderDown)) throw error;
    return reply.code(503).send({
      error: 'provider_down',
      message: 'Spotify no responde. Probá de nuevo en un rato.',
    } satisfies ErrorResponse);
  });

  /** The browser never keeps a copy: Spotify only allows a temporary one, and Redis has it. */
  const withHeaders = (reply: FastifyReply, response: CatalogResult<unknown>) =>
    reply.header('X-Cache', response.hit ? 'HIT' : 'MISS').header('Cache-Control', 'no-store');

  const notFound = (message: string) => ({ error: 'not_found', message }) satisfies ErrorResponse;

  app.get(
    '/search',
    {
      schema: {
        summary: 'Search with filters',
        querystring: searchQuerySchema,
        response: { 200: searchResponseSchema, 429: errorSchema, 503: errorSchema },
      },
    },
    async (request, reply) => {
      await limiter.use(SEARCH_LIMIT, request.user.id);
      const response = await catalog.search(request.query);
      withHeaders(reply, response);
      return response.data;
    },
  );

  app.get(
    '/resources/release/:id',
    {
      schema: {
        summary: 'Release details',
        params: idParams,
        response: { 200: releaseSchema, ...errors },
      },
    },
    async (request, reply) => {
      await limiter.use(DETAIL_LIMIT, request.user.id);
      const response = await catalog.release(request.params.id);
      if (!response) return reply.code(404).send(notFound('No encontramos este disco.'));
      withHeaders(reply, response);
      return response.data;
    },
  );

  app.get(
    '/resources/artist/:id',
    {
      schema: {
        summary: 'Artist details',
        params: idParams,
        response: { 200: artistSchema, ...errors },
      },
    },
    async (request, reply) => {
      await limiter.use(DETAIL_LIMIT, request.user.id);
      const response = await catalog.artist(request.params.id);
      if (!response) return reply.code(404).send(notFound('No encontramos este artista.'));
      withHeaders(reply, response);
      return response.data;
    },
  );

  app.get(
    '/artists/:id/releases',
    {
      schema: {
        summary: 'Discography by kind and page',
        params: idParams,
        querystring: z.object({
          kind: releaseKindSchema.optional(),
          page: z.coerce.number().int().min(1).max(1000).default(1),
        }),
        response: { 200: discographySchema, ...errors },
      },
    },
    async (request, reply) => {
      await limiter.use(DETAIL_LIMIT, request.user.id);
      const { kind, page } = request.query;
      const response = await catalog.discography(request.params.id, kind, page);
      if (!response) return reply.code(404).send(notFound('No encontramos este artista.'));
      withHeaders(reply, response);
      return response.data;
    },
  );
};
