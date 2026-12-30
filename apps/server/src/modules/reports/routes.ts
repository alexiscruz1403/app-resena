import {
  adminReportSchema,
  adminReportsSchema,
  errorSchema,
  hiddenListSchema,
  newReportSchema,
  noticesSchema,
  reportsQuerySchema,
  resolveReportSchema,
} from '@vinlist/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Limiter } from '../../lib/limiter.js';
import type { Reports } from './service.js';

const REPORT_LIMIT = { name: 'report', max: 20, seconds: 3600 };

/** Behind `requireUser`. */
export const reportRoutes: FastifyPluginAsyncZod<{ reports: Reports; limiter: Limiter }> = async (
  app,
  { reports, limiter },
) => {
  app.post(
    '/reports',
    {
      schema: {
        summary: 'Report a review, a comment or a profile',
        body: newReportSchema,
        response: {
          204: z.null(),
          400: errorSchema,
          404: errorSchema,
          409: errorSchema,
          429: errorSchema,
        },
      },
    },
    async (request, reply) => {
      await limiter.use(REPORT_LIMIT, request.user.id);
      await reports.create(request.user.id, request.body);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/me/hidden',
    {
      schema: { summary: 'Own content that was hidden', response: { 200: hiddenListSchema } },
    },
    async (request) => ({ items: await reports.hidden(request.user.id) }),
  );

  app.put(
    '/me/hidden/seen',
    { schema: { summary: 'Mark that notice as seen', response: { 204: z.null() } } },
    async (request, reply) => {
      await reports.markSeen(request.user.id);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/me/notices',
    { schema: { summary: 'What the navigation marks', response: { 200: noticesSchema } } },
    (request) => reports.notices(request.user),
  );
};

/** Behind `requireAdmin`. */
export const adminReportRoutes: FastifyPluginAsyncZod<{ reports: Reports }> = async (
  app,
  { reports },
) => {
  app.get(
    '/reports',
    {
      schema: {
        summary: 'Reports by status and kind',
        querystring: reportsQuerySchema,
        response: { 200: adminReportsSchema, 400: errorSchema },
      },
    },
    (request) => reports.list(request.query),
  );

  app.patch(
    '/reports/:id',
    {
      schema: {
        summary: 'Hide the content, dismiss the report or show the content again',
        params: z.object({ id: z.uuid() }),
        body: resolveReportSchema,
        response: {
          200: adminReportSchema,
          400: errorSchema,
          404: errorSchema,
          409: errorSchema,
        },
      },
    },
    (request) => reports.resolve(request.user.id, request.params.id, request.body),
  );
};
