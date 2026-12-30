import type { ErrorResponse } from '@vinlist/shared';
import type { FastifyError } from 'fastify';
import fp from 'fastify-plugin';
import { AppError } from '../lib/app-error.js';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

/** One shape for every error. Nothing internal reaches the client. */
export const errorsPlugin = fp(async (app) => {
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({
      error: 'not_found',
      message: 'No encontramos lo que buscás.',
    } satisfies ErrorResponse),
  );

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (hasZodFastifySchemaValidationErrors(error)) {
      return reply.code(400).send({
        error: 'invalid_data',
        message: 'Revisá los datos enviados.',
        details: error.validation.map((issue) => ({
          field: issue.instancePath.split('/').filter(Boolean).join('.'),
          message: issue.message ?? 'Dato inválido',
        })),
      } satisfies ErrorResponse);
    }
    if (error instanceof AppError) {
      if (error.retryAfter) reply.header('Retry-After', error.retryAfter);
      return reply.code(error.status).send({
        error: error.code,
        message: error.message,
        ...(error.field && { details: [{ field: error.field, message: error.message }] }),
      } satisfies ErrorResponse);
    }
    const status = error.statusCode ?? 500;
    if (status < 500) {
      return reply.code(status).send({
        error: 'invalid_request',
        message: 'No pudimos procesar el pedido.',
      } satisfies ErrorResponse);
    }
    request.log.error(error);
    return reply.code(500).send({
      error: 'internal_error',
      message: 'Algo falló de nuestro lado. Probá de nuevo en un rato.',
    } satisfies ErrorResponse);
  });
});
