import {
  artistaSchema,
  busquedaSchema,
  consultaSchema,
  discografiaSchema,
  discoSchema,
  errorSchema,
  idExternoSchema,
  type RespuestaError,
  tipoDiscoSchema,
} from '@vynlist/shared';
import type { FastifyReply } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ProveedorCaido } from './providers/provider.js';
import type { Catalogo, Respuesta } from './service.js';

const errores = { 404: errorSchema, 503: errorSchema };
const conId = z.object({ id: idExternoSchema });

export const catalogRoutes: FastifyPluginAsyncZod<{ catalogo: Catalogo }> = async (
  app,
  { catalogo },
) => {
  // The parent handler answers everything else.
  app.setErrorHandler((error, _request, reply) => {
    if (!(error instanceof ProveedorCaido)) throw error;
    return reply.code(503).send({
      error: 'proveedor_caido',
      mensaje: 'Spotify no responde. Probá de nuevo en un rato.',
    } satisfies RespuestaError);
  });

  /** The browser never keeps a copy: Spotify only allows a temporary one, and Redis has it. */
  const conCabeceras = (reply: FastifyReply, respuesta: Respuesta<unknown>) =>
    reply.header('X-Cache', respuesta.hit ? 'HIT' : 'MISS').header('Cache-Control', 'no-store');

  const noExiste = (mensaje: string) =>
    ({ error: 'no_encontrado', mensaje }) satisfies RespuestaError;

  app.get(
    '/buscar',
    {
      schema: {
        summary: 'Búsqueda con filtros',
        querystring: consultaSchema,
        response: { 200: busquedaSchema, 503: errorSchema },
      },
    },
    async (request, reply) => {
      const respuesta = await catalogo.buscar(request.query);
      conCabeceras(reply, respuesta);
      return respuesta.datos;
    },
  );

  app.get(
    '/recursos/disco/:id',
    {
      schema: {
        summary: 'Detalle de un disco',
        params: conId,
        response: { 200: discoSchema, ...errores },
      },
    },
    async (request, reply) => {
      const respuesta = await catalogo.disco(request.params.id);
      if (!respuesta) return reply.code(404).send(noExiste('No encontramos este disco.'));
      conCabeceras(reply, respuesta);
      return respuesta.datos;
    },
  );

  app.get(
    '/recursos/artista/:id',
    {
      schema: {
        summary: 'Detalle de un artista',
        params: conId,
        response: { 200: artistaSchema, ...errores },
      },
    },
    async (request, reply) => {
      const respuesta = await catalogo.artista(request.params.id);
      if (!respuesta) return reply.code(404).send(noExiste('No encontramos este artista.'));
      conCabeceras(reply, respuesta);
      return respuesta.datos;
    },
  );

  app.get(
    '/artistas/:id/discos',
    {
      schema: {
        summary: 'Discografía con tipo y página',
        params: conId,
        querystring: z.object({
          tipo: tipoDiscoSchema.optional(),
          pagina: z.coerce.number().int().min(1).max(1000).default(1),
        }),
        response: { 200: discografiaSchema, ...errores },
      },
    },
    async (request, reply) => {
      const { tipo, pagina } = request.query;
      const respuesta = await catalogo.discografia(request.params.id, tipo, pagina);
      if (!respuesta) return reply.code(404).send(noExiste('No encontramos este artista.'));
      conCabeceras(reply, respuesta);
      return respuesta.datos;
    },
  );
};
