# Vinlist

Installable web app to rate and review songs, records and artists within a small group.

The score of a record is never chosen: it is the average of its songs, and a song keeps its score on every record where it appears.

**Status:** the catalog (search, records and artists) and the accounts (invitations and profiles) work, and so do the ratings and reviews of songs, records and artists. People can follow each other, comment, like, block and report. The app can be installed, and saved records can be rated without a connection. After five scores, each person gets recommendations. Everyone can download their data and delete their account, and the administrator has a panel with the activity, the reports, the catalog and the state of the services.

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
pnpm dev          # web on http://localhost:4203, API on 4003, the worker, and a mailbox on 4103
```

No email leaves the computer: codes and links appear on http://localhost:4103. To create the administrator, open the link this prints:

```bash
pnpm --filter @vinlist/server invite-admin
```

The panel is in `/admin`, and the administrator invites everyone else from `/admin/platform`. There can be up to `MAX_GUESTS` accounts besides theirs, 5 by default.

The catalog needs an app from the [Spotify dashboard](https://developer.spotify.com/dashboard). Put its keys in `apps/server/.env`; without them, set `CATALOG_ENABLED=false`.

What comes from Spotify only stays in Redis, with an expiry. PostgreSQL stores identifiers and the data of MusicBrainz, which the worker looks up after a record or an artist is opened.

The recommendations are calculated by the worker, some seconds after each new score. They come from the scores of the person, the similar artists of [ListenBrainz](https://listenbrainz.org/) and the data of MusicBrainz, and neither needs a key. Spotify only gives the page and the cover of each one. The first list takes a minute or more, because both services accept one request per second and MusicBrainz is often busy.

Every review is written to the device first and then sent to `POST /api/sync`, once each. When two devices changed the same thing, the person chooses. The service worker keeps only the files of the app, and IndexedDB keeps the rest, always with the data of MusicBrainz. The service worker exists only in the production build, so try the app without a connection on the Docker images: `pnpm --filter @vinlist/e2e stack:up`, on http://localhost:8083.

The link of a public profile shows its name and photo when it is shared. Those apps do not run JavaScript, so in the images the web container asks the API for that page.

The administrator can not delete their own account from the app. From the server, `node dist/cli/delete-account.js @username` deletes any of them.

To remove test data, `pnpm db:clear --all` empties the database and `pnpm db:clear someone@example.com` removes one person. Both only say what they would delete until `--yes` is added. The account of the administrator always stays: only their reviews, comments, followers and the rest of their activity are removed.

The worker emails the administrator when a backup is late, Spotify rejects the requests or a job fails, and [a scheduled workflow](.github/workflows/monitor.yml) checks from outside that the app answers.

| Command                                                | What it does                          |
| ------------------------------------------------------ | ------------------------------------- |
| `pnpm test`                                            | Unit and integration tests            |
| `pnpm lint`, `pnpm typecheck`, `pnpm format:check`     | Static checks                         |
| `pnpm --filter @vinlist/e2e stack:up`, `pnpm test:e2e` | End-to-end tests on the Docker images |
| `pnpm db:generate --name=<change>`                     | New migration from `src/db/schema.ts` |

A migration also has to work with the previous version of the app, because a failed deploy restores the images but not the database.
