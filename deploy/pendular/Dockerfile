# syntax=docker/dockerfile:1
# Pendular: the parking/mobility API (target "api") and the two sites, the employee app and the
# mobility desk, served by a small Caddy (target "web"). One API image serves both the real
# instance (PARKING_MODE=production) and the demo (PARKING_MODE=demo); see compose.yml.
# Build context: the repository root.

# Base images: Docker Hub by default; NODE_IMAGE / CADDY_IMAGE name a mirror when Docker Hub limits the
# pulls (compose.yml: PENDULAR_NODE_IMAGE, PENDULAR_CADDY_IMAGE).
ARG NODE_IMAGE=node:22-bookworm-slim
ARG CADDY_IMAGE=caddy:2.8-alpine

FROM ${NODE_IMAGE} AS base
ENV CI=true
RUN corepack enable
WORKDIR /app

# --- dependencies of the parking workspaces (cached until a manifest or the lockfile changes) ---
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/engine/package.json packages/engine/
COPY packages/paths/package.json packages/paths/
COPY packages/reach/package.json packages/reach/
COPY packages/parking/package.json packages/parking/
COPY packages/parking-ui/package.json packages/parking-ui/
COPY apps/parking-api/package.json apps/parking-api/
COPY apps/parking-desk/package.json apps/parking-desk/
COPY apps/parking-me/package.json apps/parking-me/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile \
      --filter "@pareto/parking-api..." --filter "@pareto/parking-desk..." --filter "@pareto/parking-me..." --filter "."

# --- the sites: employee app at /, desk at /desk/ (one host each instance) ---
FROM deps AS build
ARG PARKING_ME_BASE=/
ARG PARKING_DESK_BASE=/desk/
ARG VITE_ME_URL=/
ARG VITE_DESK_URL=/desk/
# No in-browser mock (?mock=1) in the built sites: both instances have their API.
ARG VITE_PARKING_MOCK=0
ENV VITE_PARKING_MOCK=$VITE_PARKING_MOCK
COPY tsconfig.base.json ./
COPY packages packages
# The sites take their fonts, icons, design tokens and pictograms from the Pareto site.
COPY apps/web/public apps/web/public
COPY apps/web/src apps/web/src
# ?mock=1 pulls the API's seed into the sites (packages/parking-ui/src/mock.ts, a lazy chunk).
COPY apps/parking-api apps/parking-api
COPY apps/parking-desk apps/parking-desk
COPY apps/parking-me apps/parking-me
COPY data/demo data/demo
RUN PARKING_ME_BASE="$PARKING_ME_BASE" VITE_ME_URL="$VITE_ME_URL" VITE_DESK_URL="$VITE_DESK_URL" \
      pnpm --filter @pareto/parking-me build \
 && PARKING_DESK_BASE="$PARKING_DESK_BASE" VITE_ME_URL="$VITE_ME_URL" VITE_DESK_URL="$VITE_DESK_URL" \
      pnpm --filter @pareto/parking-desk build

# --- web: static files; /api/ goes to the instance's API (Caddyfile next to this file) ---
FROM ${CADDY_IMAGE} AS web
COPY --from=build /app/apps/parking-me/dist /srv/me
COPY --from=build /app/apps/parking-desk/dist /srv/desk
COPY deploy/pendular/Caddyfile /etc/caddy/Caddyfile

# --- api: sources run with tsx, like the Pareto app ---
FROM deps AS api
ENV NODE_ENV=production
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/parking-api apps/parking-api
# The demo fixtures and the world-sim start state (the real instance reads the fixtures' reference
# tables only; its company lives in Postgres).
COPY data/demo data/demo
RUN mkdir -p /files && chown node:node /files
USER node
WORKDIR /app/apps/parking-api
ENV PARKING_API_HOST=0.0.0.0 PARKING_API_PORT=8789 PARKING_FILES_DIR=/files
EXPOSE 8789
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=4 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PARKING_API_PORT||8789)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["/app/node_modules/.bin/tsx", "src/server.ts"]
