# Vynlist

Installable web app to rate and review songs, records and artists within a small group.

The score of a record is never chosen: it is the average of its songs, and a song keeps its score on every record where it appears.

**Status:** the base is in place (monorepo, database, deploy and backup). The catalog and the accounts come next.

## Structure

| Folder            | Contents                                                      |
| ----------------- | ------------------------------------------------------------- |
| `apps/web`        | Angular 22 with Tailwind                                      |
| `apps/server`     | Fastify API and pg-boss worker, with Drizzle on PostgreSQL 17 |
| `packages/shared` | Zod schemas and types used by both                            |
| `e2e`             | Playwright tests against the production images                |
| `deploy`          | Docker, Caddy, deploy and backup scripts                      |

## Development

Needs Node 24, pnpm and Docker.

```bash
pnpm install
cp apps/server/.env.example apps/server/.env
pnpm db:up        # PostgreSQL on 5436 and Redis on 6382
pnpm db:migrate
pnpm dev          # web on http://localhost:4203, API on 4003
```

| Command                                                | What it does                          |
| ------------------------------------------------------ | ------------------------------------- |
| `pnpm test`                                            | Unit and integration tests            |
| `pnpm lint`, `pnpm typecheck`, `pnpm format:check`     | Static checks                         |
| `pnpm --filter @vynlist/e2e stack:up`, `pnpm test:e2e` | End-to-end tests on the Docker images |
| `pnpm db:generate --name=<change>`                     | New migration from `src/db/schema.ts` |

A migration also has to work with the previous version of the app, because a failed deploy restores the images but not the database.
