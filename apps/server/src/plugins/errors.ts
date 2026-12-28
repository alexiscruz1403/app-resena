import type { RespuestaError } from '@vynlist/shared';
import type { FastifyError } from 'fastify';
import fp from 'fastify-plugin';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

/** One shape for every error. Nothing internal reaches the client. */
export const errorsPlugin = fp(async (app) => {
  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({
      error: 'no_encontrado',
      mensaje: 'No encontramos lo que buscás.',
    } satisfies RespuestaError),
  );

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (hasZodFastifySchemaValidationErrors(error)) {
      return reply.code(400).send({
        error: 'datos_invalidos',
        mensaje: 'Revisá los datos enviados.',
        detalles: error.validation.map((issue) => ({
          campo: issue.instancePath.split('/').filter(Boolean).join('.'),
          mensaje: issue.message ?? 'Dato inválido',
        })),
      } satisfies RespuestaError);
    }
    const status = error.statusCode ?? 500;
    if (status < 500) {
      return reply.code(status).send({
        error: 'pedido_invalido',
        mensaje: 'No pudimos procesar el pedido.',
      } satisfies RespuestaError);
    }
    request.log.error(error);
    return reply.code(500).send({
      error: 'error_interno',
      mensaje: 'Algo falló de nuestro lado. Probá de nuevo en un rato.',
    } satisfies RespuestaError);
  });
});
