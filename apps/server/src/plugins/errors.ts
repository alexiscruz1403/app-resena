import type { RespuestaError } from '@vynlist/shared';
import type { FastifyError } from 'fastify';
import fp from 'fastify-plugin';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

/** One shape for every error. Nothing internal reaches the client. */
export const errorsPlugin = fp(async (app) => {
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({
      error: 'not_found',
      message: 'No encontramos lo que buscás.',
    } satisfies RespuestaError),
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
      } satisfies RespuestaError);
    }
    const status = error.statusCode ?? 500;
    if (status < 500) {
      return reply.code(status).send({
        error: 'invalid_request',
        message: 'No pudimos procesar el pedido.',
      } satisfies RespuestaError);
    }
    request.log.error(error);
    return reply.code(500).send({
      error: 'internal_error',
      message: 'Algo falló de nuestro lado. Probá de nuevo en un rato.',
    } satisfies RespuestaError);
  });
});
