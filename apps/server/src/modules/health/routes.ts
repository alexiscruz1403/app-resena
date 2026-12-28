import { type EstadoServicio, saludSchema } from '@vynlist/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type pg from 'pg';

const TIMEOUT_MS = 2_000;

async function check(probe: () => Promise<unknown>): Promise<EstadoServicio> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), TIMEOUT_MS);
  });
  try {
    await Promise.race([probe(), timeout]);
    return 'ok';
  } catch {
    return 'caido';
  } finally {
    clearTimeout(timer);
  }
}

export const healthRoutes: FastifyPluginAsyncZod<{
  pool: pg.Pool;
  version: string;
  catalogo: boolean;
}> = async (app, { pool, version, catalogo }) => {
  app.get(
    '/salud',
    {
      // Docker asks every few seconds: only failures are worth a log line.
      logLevel: 'warn',
      schema: {
        summary: 'Estado de los servicios',
        response: { 200: saludSchema, 503: saludSchema },
      },
    },
    async (_request, reply) => {
      const [base, cache] = await Promise.all([
        check(() => pool.query('SELECT 1')),
        check(() => app.redis.ping()),
      ]);
      const estado = base === 'caido' ? 'caido' : cache === 'caido' ? 'degradado' : 'ok';
      return reply
        .header('Cache-Control', 'no-store')
        .code(base === 'ok' ? 200 : 503)
        .send({ estado, version, catalogo, servicios: { base, cache } });
    },
  );
};
