import { TERMS_VERSION } from '@vynlist/shared';
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyReply } from 'fastify';
import fp from 'fastify-plugin';
import { AppError } from '../lib/app-error.js';
import type { Auth } from '../modules/auth/auth.js';

export type SessionUser = Auth['$Infer']['Session']['user'];

declare module 'fastify' {
  interface FastifyRequest {
    /** Only in the routes behind `requireUser`. */
    user: SessionUser;
  }
  interface FastifyContextConfig {
    /** Works before accepting the current terms: to read them, accept them or leave. */
    allowOldTerms?: boolean;
  }
  interface FastifyInstance {
    requireUser: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireAdmin: (request: FastifyRequest) => Promise<void>;
  }
}

/** Better Auth answers with the headers of the web: this passes its cookies to Fastify. */
export function passCookies(reply: FastifyReply, headers: Headers): void {
  for (const cookie of headers.getSetCookie()) reply.header('Set-Cookie', cookie);
}

export const authPlugin = fp<{ auth: Auth; origin: string }>(async (app, { auth, origin }) => {
  app.decorateRequest('user', null as unknown as SessionUser);

  // The cookie is SameSite=Lax. This also stops the requests of another subdomain.
  app.addHook('onRequest', async (request) => {
    if (request.method === 'GET' || request.method === 'HEAD') return;
    const from = request.headers.origin;
    if (from !== undefined && from !== origin) {
      throw new AppError(403, 'wrong_origin', 'El pedido no salió de la app.');
    }
  });

  app.decorate('requireUser', async (request, reply) => {
    const { headers, response } = await auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
      returnHeaders: true,
    });
    passCookies(reply, headers);
    // Nobody but this person can keep a copy of the answer.
    reply.header('Cache-Control', 'no-store');
    if (!response) throw new AppError(401, 'unauthenticated', 'Iniciá sesión para seguir.');
    request.user = response.user;
    if (
      response.user.termsVersion !== TERMS_VERSION &&
      !request.routeOptions.config.allowOldTerms
    ) {
      throw new AppError(403, 'terms_required', 'Para seguir hace falta aceptar los términos.');
    }
  });

  app.decorate('requireAdmin', async (request) => {
    if (request.user.role !== 'admin') {
      throw new AppError(403, 'forbidden', 'Esta sección es de la administración.');
    }
  });
});
