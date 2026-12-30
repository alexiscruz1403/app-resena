import { type ServiceStatus, healthSchema } from '@vinlist/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import type { Db } from '../../db/client.js';
import { readSignals } from '../admin/signals.js';

const TIMEOUT_MS = 2_000;

async function check(probe: () => Promise<unknown>): Promise<ServiceStatus> {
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
  db: Db;
  version: string;
  catalog: boolean;
}> = async (app, { db, version, catalog }) => {
  app.get(
    '/health',
    {
      // Docker asks every few seconds: only failures are worth a log line.
      logLevel: 'warn',
      schema: {
        summary: 'Status of the services',
        response: { 200: healthSchema, 503: healthSchema },
      },
    },
    async (_request, reply) => {
      const [base, cache, worker] = await Promise.all([
        check(() => db.execute('SELECT 1')),
        check(() => app.redis.ping()),
        check(async () => {
          const { worker } = await readSignals(db);
          if (!worker.at || worker.late) throw new Error('not seen');
        }),
      ]);
      const state = base === 'down' ? 'down' : cache === 'down' ? 'degraded' : 'ok';
      return reply
        .header('Cache-Control', 'no-store')
        .code(base === 'ok' ? 200 : 503)
        .send({ status: state, version, catalog, services: { database: base, cache, worker } });
    },
  );
};
