# syntax=docker/dockerfile:1
# The Plaza demo (compose.yml next to this file): one Node image (target "node") for the shop API
# (apps/plaza-api), the admin API (apps/plaza-admin-api), the mock partners (apps/partners) and the
# Perrons in front of them (apps/perron),
# each started with its own command; and a small Caddy (target "web") with the two sites built in:
# the shop at / and the admin at /admin/. Paths is the Pareto app image (deploy/Dockerfile.app).
# Build context: the repository root.

ARG NODE_IMAGE=node:22-bookworm-slim
ARG CADDY_IMAGE=caddy:2.8-alpine

FROM ${NODE_IMAGE} AS base
ENV CI=true
RUN corepack enable
WORKDIR /app

# --- dependencies of the Plaza workspaces (cached until a manifest or the lockfile changes) ---
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/engine/package.json packages/engine/
COPY packages/osdm/package.json packages/osdm/
COPY packages/plaza-db/package.json packages/plaza-db/
COPY packages/schemas/package.json packages/schemas/
COPY apps/plaza-api/package.json apps/plaza-api/
COPY apps/plaza-admin-api/package.json apps/plaza-admin-api/
COPY apps/partners/package.json apps/partners/
COPY apps/perron/package.json apps/perron/
COPY apps/plaza/package.json apps/plaza/
COPY apps/plaza-admin/package.json apps/plaza-admin/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile \
      --filter "@pareto/plaza-api..." --filter "@pareto/plaza-admin-api..." --filter "@pareto/partners..." --filter "@pareto/perron..." \
      --filter "@pareto/plaza-web..." --filter "@pareto/plaza-admin..." --filter "."

# --- the two sites ---
FROM deps AS build
# Paths, for "Plan a trip" in the shop: on the same host, under /paths/ (compose.yml).
ARG VITE_PATHS_URL=/paths/
# The Umami site the shop counts its pages for (deploy/stats-sites.mjs, "Plaza demo"); empty: none.
ARG VITE_PLAZA_STATS_WEBSITE=""
# The shop's demo dashboard (/demo) and the admin's demo tools (#/demo) link to each other.
ARG VITE_PLAZA_ADMIN_URL=/admin/
ARG VITE_PLAZA_SHOP_URL=/
# Pocket (/pocket/ of the same build): on a host of its own in the demo (compose.yml); the shop links to it.
ARG VITE_POCKET_URL=/pocket/
COPY tsconfig.base.json ./
COPY apps/web/public apps/web/public
# The admin takes the design tokens of the Pareto site.
COPY apps/web/src/styles apps/web/src/styles
COPY apps/plaza-api/src apps/plaza-api/src
COPY packages/osdm packages/osdm
COPY data/mybuxi data/mybuxi
# The shop's ticket page reads the shared ticket schema's types.
COPY packages/schemas packages/schemas
COPY apps/plaza apps/plaza
COPY apps/plaza-admin apps/plaza-admin
RUN VITE_PATHS_URL="$VITE_PATHS_URL" VITE_PLAZA_STATS_WEBSITE="$VITE_PLAZA_STATS_WEBSITE" VITE_PLAZA_ADMIN_URL="$VITE_PLAZA_ADMIN_URL" \
      VITE_POCKET_URL="$VITE_POCKET_URL" VITE_PLAZA_SHOP_URL="$VITE_PLAZA_SHOP_URL" pnpm --filter @pareto/plaza-web build \
 && VITE_PLAZA_SHOP_URL="$VITE_PLAZA_SHOP_URL" pnpm --filter @pareto/plaza-admin build

FROM ${CADDY_IMAGE} AS web
COPY --from=build /app/apps/plaza/dist /srv/shop
COPY --from=build /app/apps/plaza-admin/dist /srv/admin
COPY deploy/plaza/Caddyfile /etc/caddy/Caddyfile

# --- node: the two APIs, the mocks and the Perrons, TypeScript run with tsx ---
FROM deps AS node
ENV NODE_ENV=production
COPY tsconfig.base.json ./
COPY packages/engine packages/engine
COPY packages/osdm packages/osdm
# mybuxi's virtual stops and fare zones (packages/osdm/src/mybuxi.ts reads them).
COPY data/mybuxi data/mybuxi
COPY packages/plaza-db packages/plaza-db
COPY packages/schemas packages/schemas
COPY apps/plaza-api apps/plaza-api
COPY apps/plaza-admin-api apps/plaza-admin-api
COPY apps/partners apps/partners
COPY apps/perron apps/perron
USER node
# Each service sets its working directory (compose.yml) and runs: tsx src/server.ts
WORKDIR /app/apps/plaza-api
CMD ["/app/node_modules/.bin/tsx", "src/server.ts"]
