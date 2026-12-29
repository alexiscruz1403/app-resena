import {
  adminActionsSchema,
  adminRecordingsSchema,
  adminReleaseDetailSchema,
  adminReleasesSchema,
  createdInvitationSchema,
  editReleaseSchema,
  errorSchema,
  mergeRecordingsSchema,
  newInvitationSchema,
  newReleaseSchema,
  registrationSchema,
} from '@vynlist/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Db } from '../../db/client.js';
import type { Accounts } from '../auth/accounts.js';
import { lastActions } from './actions.js';
import type { Invitations } from './invitations.js';
import type { AdminResources } from './resources.js';

const idParams = z.object({ id: z.uuid() });
const errors = { 400: errorSchema, 404: errorSchema };

/** Behind `requireUser` and `requireAdmin`. */
export const adminRoutes: FastifyPluginAsyncZod<{
  db: Db;
  accounts: Accounts;
  invitations: Invitations;
  resources: AdminResources;
}> = async (app, { db, accounts, invitations, resources }) => {
  app.get(
    '/platform/registration',
    {
      schema: {
        summary: 'Places, open registration and invitations nobody used',
        response: { 200: registrationSchema },
      },
    },
    () => invitations.registration(),
  );

  app.put(
    '/platform/registration',
    {
      schema: {
        summary: 'Open or close the registration without an invitation',
        body: z.object({ open: z.boolean() }),
        response: { 200: registrationSchema, 400: errorSchema },
      },
    },
    async (request) => {
      await accounts.setOpen(request.user.id, request.body.open);
      return invitations.registration();
    },
  );

  app.post(
    '/platform/invitations',
    {
      schema: {
        summary: 'Create an invitation. Its link is shown only now',
        body: newInvitationSchema,
        response: { 201: createdInvitationSchema, 400: errorSchema, 409: errorSchema },
      },
    },
    async (request, reply) => {
      const url = await invitations.create(request.user.id, request.body.note);
      return reply.code(201).send({ url });
    },
  );

  app.delete(
    '/platform/invitations/:id',
    {
      schema: {
        summary: 'Cancel an invitation, or remove an expired one',
        params: idParams,
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      await invitations.revoke(request.user.id, request.params.id);
      return reply.code(204).send(null);
    },
  );

  app.get(
    '/platform/actions',
    {
      schema: {
        summary: 'The last things the administrator did',
        response: { 200: adminActionsSchema },
      },
    },
    () => lastActions(db),
  );

  app.get(
    '/resources/releases',
    {
      schema: {
        summary: 'Registered records',
        querystring: z.object({ q: z.string().trim().max(100).default('') }),
        response: { 200: adminReleasesSchema },
      },
    },
    async (request) => ({ releases: await resources.releases(request.query.q) }),
  );

  app.post(
    '/resources/releases',
    {
      schema: {
        summary: 'Add a record by hand',
        body: newReleaseSchema,
        response: { 201: adminReleaseDetailSchema, 400: errorSchema },
      },
    },
    async (request, reply) =>
      reply.code(201).send(await resources.create(request.user.id, request.body)),
  );

  app.get(
    '/resources/releases/:id',
    {
      schema: {
        summary: 'A registered record and its songs',
        params: idParams,
        response: { 200: adminReleaseDetailSchema, ...errors },
      },
    },
    (request) => resources.release(request.params.id),
  );

  app.patch(
    '/resources/releases/:id',
    {
      schema: {
        summary: 'Correct a record',
        params: idParams,
        body: editReleaseSchema,
        response: { 200: adminReleaseDetailSchema, ...errors },
      },
    },
    (request) => resources.edit(request.user.id, request.params.id, request.body),
  );

  app.get(
    '/resources/recordings',
    {
      schema: {
        summary: 'Registered songs',
        querystring: z.object({
          q: z.string().trim().min(1).max(100),
          except: z.uuid().optional(),
        }),
        response: { 200: adminRecordingsSchema, 400: errorSchema },
      },
    },
    async (request) => ({
      recordings: await resources.recordings(request.query.q, request.query.except),
    }),
  );

  app.post(
    '/resources/recordings/merge',
    {
      schema: {
        summary: 'Join two rows of the same song',
        body: mergeRecordingsSchema,
        response: { 204: z.null(), ...errors },
      },
    },
    async (request, reply) => {
      await resources.merge(request.user.id, request.body.keep, request.body.remove);
      return reply.code(204).send(null);
    },
  );
};
