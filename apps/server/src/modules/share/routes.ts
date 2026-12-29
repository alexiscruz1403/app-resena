import { readFile } from 'node:fs/promises';
import { usernameSchema } from '@vynlist/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { Profiles } from '../profiles/service.js';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};
const escape = (text: string) => text.replace(/[&<>"']/g, (letter) => ESCAPES[letter]!);

/**
 * The page of a profile with what the apps show when its link is shared (PER-6): they do not run
 * JavaScript. A private profile answers exactly the same as one that does not exist.
 */
export const shareRoutes: FastifyPluginAsync<{
  profiles: Profiles;
  index: string;
  publicUrl: string;
}> = async (app, { profiles, index, publicUrl }) => {
  const page = await readFile(index, 'utf8');
  if (!page.includes('</head>')) throw new Error(`${index} is not the page of the app`);

  app.get<{ Params: { username: string } }>(
    '/profile/:username',
    { schema: { hide: true } },
    async (request, reply) => {
      reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-store');
      const username = usernameSchema.safeParse(request.params.username);
      const found = username.success ? await profiles.public(username.data) : null;
      if (!found) return page;
      const { card } = found;
      const absolute = (path: string) => new URL(path, publicUrl).href;
      const tags = {
        'og:site_name': 'Vynlist',
        'og:type': 'profile',
        'og:title': card.name,
        'og:description': `@${card.username} en Vynlist`,
        'og:url': absolute(`/profile/${card.username}`),
        ...(card.photo && { 'og:image': absolute(card.photo) }),
      };
      const html = Object.entries(tags)
        .map(
          ([property, content]) => `<meta property="${property}" content="${escape(content)}" />`,
        )
        .join('');
      return page.replace('</head>', () => `${html}</head>`);
    },
  );
};
