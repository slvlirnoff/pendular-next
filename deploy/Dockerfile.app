# syntax=docker/dockerfile:1
# Pareto app: builds the site, its redesign, Paths and Prism, runs the API (which also serves
# them: the site at /, the redesign at /next/, Paths at /paths/ (and its widget at /embed/), Prism at /prisme/ when the API is
# given a Valhalla, see compose.yml) on :8787.
# Build context: the repository root (docker compose does this, see compose.yml).

FROM node:22-bookworm-slim AS base
ENV CI=true
RUN corepack enable
WORKDIR /app

# --- dependencies (cached until a manifest or the lockfile changes) ---
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/web-next/package.json apps/web-next/
COPY apps/paths/package.json apps/paths/
COPY apps/paths-embed/package.json apps/paths-embed/
COPY apps/prisme/package.json apps/prisme/
COPY packages/engine/package.json packages/engine/
COPY packages/paths/package.json packages/paths/
COPY packages/reach/package.json packages/reach/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# --- build the site, and the redesign and Paths that reuse parts of it ---
FROM deps AS build
# What an installation of Paths sets (see the README, "Paths"); empty = the defaults.
ARG VITE_PATHS_BOUNDS=""
ARG VITE_PATHS_TICKET_URL=""
ARG VITE_PATHS_PLANNER_URL=""
# Plaza, the shop of the on-demand demonstration: its basket and its rides (https://plaza.example.ch).
ARG VITE_PATHS_PLAZA_URL=""
ARG VITE_PATHS_RIDE_URL=""
# Paths on a host of its own (PATHS_HOST) links to Pareto there: https://pareto.example.ch
ARG VITE_PARETO_URL=""
# Paths under /paths/ of a host that is not Pareto's (the Plaza demo, deploy/plaza) links to Pareto there.
ARG VITE_PATHS_PARETO_URL=""
COPY tsconfig.base.json ./
COPY packages/engine packages/engine
COPY packages/paths packages/paths
COPY packages/reach packages/reach
COPY apps/web apps/web
COPY apps/web-next apps/web-next
COPY apps/paths apps/paths
COPY apps/paths-embed apps/paths-embed
COPY apps/prisme apps/prisme
RUN pnpm --filter @pareto/web build && pnpm --filter @pareto/web-next build && pnpm --filter @pareto/prisme-web build \
    && PRISME_BASE=/ PRISME_OUT_DIR=dist-root pnpm --filter @pareto/prisme-web build \
    && VITE_PATHS_BOUNDS="$VITE_PATHS_BOUNDS" VITE_PATHS_TICKET_URL="$VITE_PATHS_TICKET_URL" VITE_PATHS_PLANNER_URL="$VITE_PATHS_PLANNER_URL" VITE_PATHS_PLAZA_URL="$VITE_PATHS_PLAZA_URL" VITE_PATHS_RIDE_URL="$VITE_PATHS_RIDE_URL" \
       VITE_PARETO_URL="$VITE_PATHS_PARETO_URL" pnpm --filter @pareto/paths-web build \
    && VITE_PATHS_BOUNDS="$VITE_PATHS_BOUNDS" VITE_PATHS_TICKET_URL="$VITE_PATHS_TICKET_URL" VITE_PATHS_PLANNER_URL="$VITE_PATHS_PLANNER_URL" VITE_PATHS_PLAZA_URL="$VITE_PATHS_PLAZA_URL" VITE_PATHS_RIDE_URL="$VITE_PATHS_RIDE_URL" \
       VITE_PARETO_URL="$VITE_PARETO_URL" PATHS_BASE=/ PATHS_OUT_DIR=dist-root pnpm --filter @pareto/paths-web build \
    && pnpm --filter @pareto/paths-embed build

# --- runtime: API sources run with tsx (the engine has no build step) ---
FROM base AS runtime
ENV NODE_ENV=production
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY apps/web-next/package.json apps/web-next/
COPY apps/paths/package.json apps/paths/
COPY packages/engine/package.json packages/engine/
COPY packages/paths/package.json packages/paths/
COPY packages/reach/package.json packages/reach/
# Root dev dependencies are kept on purpose: tsx (declared there) is what runs the API.
# The web workspace's own dependencies (react, vite...) are left out.
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    NODE_ENV=development pnpm install --frozen-lockfile --filter "@pareto/api..." --filter "."
COPY tsconfig.base.json ./
COPY packages/engine packages/engine
COPY packages/paths packages/paths
COPY packages/reach packages/reach
COPY apps/api apps/api
COPY --from=build /app/apps/web/dist apps/web/dist
COPY --from=build /app/apps/web-next/dist apps/web-next/dist
COPY --from=build /app/apps/paths/dist apps/paths/dist
COPY --from=build /app/apps/paths/dist-root apps/paths/dist-root
COPY --from=build /app/apps/paths-embed/dist apps/paths-embed/dist
COPY --from=build /app/apps/prisme/dist apps/prisme/dist
COPY --from=build /app/apps/prisme/dist-root apps/prisme/dist-root

USER node
# server.ts serves '../web/dist', '../web-next/dist', '../paths/dist' and '../prisme/dist' relative to the working directory, so the cwd must be apps/api.
WORKDIR /app/apps/api
ENV PORT=8787
EXPOSE 8787
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["/app/node_modules/.bin/tsx", "src/server.ts"]
