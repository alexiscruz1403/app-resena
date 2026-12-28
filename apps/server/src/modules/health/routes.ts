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
    return 'down';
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
    '/health',
    {
      // Docker asks every few seconds: only failures are worth a log line.
      logLevel: 'warn',
      schema: {
        summary: 'Status of the services',
        response: { 200: saludSchema, 503: saludSchema },
      },
    },
    async (_request, reply) => {
      const [base, cache] = await Promise.all([
        check(() => pool.query('SELECT 1')),
        check(() => app.redis.ping()),
      ]);
      const estado = base === 'down' ? 'down' : cache === 'down' ? 'degraded' : 'ok';
      return reply
        .header('Cache-Control', 'no-store')
        .code(base === 'ok' ? 200 : 503)
        .send({ status: estado, version, catalog: catalogo, services: { database: base, cache } });
    },
  );
};
