# syntax=docker/dockerfile:1.7
# Production images of the monorepo. Targets: api (also runs the worker), migrate and web.
# Build context: the repo root.

FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0 TURBO_TELEMETRY_DISABLED=1
WORKDIR /repo
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN corepack enable && corepack install

# ── Build the whole monorepo ─────────────────────────────────────────────
FROM base AS build
# Only a change in the dependencies downloads them again.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --offline
RUN pnpm build

# ── Production dependencies of the server, with the versions of the lockfile ──
FROM base AS server-deps
COPY apps/server/package.json apps/server/
COPY packages/shared/package.json packages/shared/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
  pnpm install --prod --frozen-lockfile --filter "@vynlist/server..."

# ── API and worker ───────────────────────────────────────────────────────
FROM node:24-bookworm-slim AS api
ENV NODE_ENV=production PORT=4000 INDEX_HTML=/app/apps/web/index.html
# The volume for profile photos takes its owner from this folder.
RUN install -d -o node -g node /data
WORKDIR /app
COPY --from=server-deps /repo ./
COPY --from=build /repo/packages/shared/dist packages/shared/dist
COPY --from=build /repo/apps/server/src/db/migrations apps/server/src/db/migrations
COPY --from=build /repo/apps/server/dist apps/server/dist
# The API adds to it what is shown when the link of a profile is shared.
COPY --from=build /repo/apps/web/dist/web/browser/index.html apps/web/index.html
WORKDIR /app/apps/server
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:4000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/api.js"]
# Last, so a new commit does not invalidate the layers above.
ARG APP_VERSION=dev
ENV APP_VERSION=$APP_VERSION

# ── Migrations ───────────────────────────────────────────────────────────
FROM api AS migrate
HEALTHCHECK NONE
CMD ["node", "dist/db/migrate.js"]

# ── Web: Angular files served by a small Caddy ───────────────────────────
FROM caddy:2-alpine AS web
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY --from=build /repo/apps/web/dist/web/browser /srv
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=5 \
  CMD wget -q --spider http://127.0.0.1/ || exit 1
