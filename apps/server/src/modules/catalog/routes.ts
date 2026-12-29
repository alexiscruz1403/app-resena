import {
  artistSchema,
  searchResponseSchema,
  searchQuerySchema,
  discographySchema,
  releaseSchema,
  errorSchema,
  externalIdSchema,
  type ErrorResponse,
  releaseKindSchema,
} from '@vynlist/shared';
import type { FastifyReply } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ProviderDown } from './providers/provider.js';
import type { Catalog, CatalogResult } from './service.js';

const errors = { 404: errorSchema, 503: errorSchema };
const idParams = z.object({ id: externalIdSchema });

export const catalogRoutes: FastifyPluginAsyncZod<{ catalog: Catalog }> = async (
  app,
  { catalog },
) => {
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
        response: { 200: searchResponseSchema, 503: errorSchema },
      },
    },
    async (request, reply) => {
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
      const { kind, page } = request.query;
      const response = await catalog.discography(request.params.id, kind, page);
      if (!response) return reply.code(404).send(notFound('No encontramos este artista.'));
      withHeaders(reply, response);
      return response.data;
    },
  );
};
