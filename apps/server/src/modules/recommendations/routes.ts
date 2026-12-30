import { recommendationsSchema } from '@vinlist/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Recommendations } from './service.js';

/** Behind `requireUser`. */
export const recommendationRoutes: FastifyPluginAsyncZod<{
  recommendations: Recommendations;
}> = async (app, { recommendations }) => {
  app.get(
    '/recommendations',
    {
      schema: {
        summary: 'What to listen to next, or how much is missing to know it',
        response: { 200: recommendationsSchema },
      },
    },
    async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      return recommendations.of(request.user.id);
    },
  );
};
