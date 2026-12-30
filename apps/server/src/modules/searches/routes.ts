import {
  errorSchema,
  newSearchSchema,
  RECENT_SEARCHES,
  recentSearchesSchema,
} from '@vinlist/shared';
import { and, desc, eq, notInArray } from 'drizzle-orm';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import { searchHistory } from '../../db/schema.js';
import { recentSearches } from './service.js';

/** Behind `requireUser`. Each person only reaches their own searches. */
export const searchesRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  const recent = (userId: string) =>
    db
      .select({ id: searchHistory.id })
      .from(searchHistory)
      .where(eq(searchHistory.userId, userId))
      .orderBy(desc(searchHistory.createdAt), desc(searchHistory.id))
      .limit(RECENT_SEARCHES);

  app.get(
    '/searches',
    { schema: { summary: 'Recent searches', response: { 200: recentSearchesSchema } } },
    async (request) => ({ searches: await recentSearches(db, request.user.id) }),
  );

  app.post(
    '/searches',
    {
      schema: {
        summary: 'Remember a search the person finished',
        body: newSearchSchema,
        response: { 204: z.null(), 400: errorSchema },
      },
    },
    async (request, reply) => {
      const { q, kind, artist } = request.body;
      const userId = request.user.id;
      await db
        .insert(searchHistory)
        .values({ userId, query: q, filters: { kind, artist } })
        .onConflictDoUpdate({
          target: [searchHistory.userId, searchHistory.query, searchHistory.filters],
          set: { createdAt: new Date() },
        });
      // What is no longer shown is not kept.
      await db
        .delete(searchHistory)
        .where(and(eq(searchHistory.userId, userId), notInArray(searchHistory.id, recent(userId))));
      return reply.code(204).send(null);
    },
  );

  app.delete(
    '/searches',
    { schema: { summary: 'Forget every search', response: { 204: z.null() } } },
    async (request, reply) => {
      await db.delete(searchHistory).where(eq(searchHistory.userId, request.user.id));
      return reply.code(204).send(null);
    },
  );

  app.delete(
    '/searches/:id',
    {
      schema: {
        summary: 'Forget one search',
        params: z.object({ id: z.uuid() }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      await db
        .delete(searchHistory)
        .where(
          and(eq(searchHistory.id, request.params.id), eq(searchHistory.userId, request.user.id)),
        );
      return reply.code(204).send(null);
    },
  );
};
