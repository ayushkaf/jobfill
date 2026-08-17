# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# JobFill production image.
#
# debian-slim, NOT alpine. Prisma's query engine needs OpenSSL, and the musl
# builds are a recurring source of "engine not found for the current platform"
# at runtime rather than at build time. The size difference does not justify
# debugging that on a deploy night.
#
# Node 22 to match the `engines` field and the Node the test suite runs on.
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS base
ENV PNPM_HOME=/tmp NEXT_TELEMETRY_DISABLED=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app


# ---------------------------------------------------------------------------
# deps — installed from the lockfile only, so this layer caches until the
# lockfile actually changes. This is an npm WORKSPACES monorepo, so the root
# package.json AND every workspace package.json must be present or npm resolves
# a different tree than `npm ci` at the root would.
# ---------------------------------------------------------------------------
FROM base AS deps
COPY package.json package-lock.json ./
COPY web/package.json      web/package.json
COPY extension/package.json extension/package.json
RUN npm ci --include=dev


# ---------------------------------------------------------------------------
# build
# ---------------------------------------------------------------------------
FROM base AS build
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/web/node_modules ./web/node_modules
COPY . .

# The provider is rewritten from DATABASE_URL by scripts/set-db-provider.mjs,
# which runs in `prebuild`. Inside the build container there is no database and
# no real DATABASE_URL, so pass a syntactically valid postgres URL: it is never
# connected to, it only selects the provider and generates the right client.
# Getting this wrong produces a SQLITE client in a Postgres image, and the
# failure surfaces at runtime as "the URL must start with file:".
ARG DATABASE_URL="postgresql://build:build@localhost:5432/build?schema=public"
ENV DATABASE_URL=$DATABASE_URL

# Placeholders so `next build` can evaluate server modules while prerendering.
# They never reach the runtime image — compose supplies the real values.
ENV JWT_SECRET="build-time-placeholder-not-used-at-runtime-0000000000"
ENV AUDIT_SEAL_SECRET="build-time-placeholder-not-used-at-runtime-0000000000"
ENV ENCRYPTION_KEY="YnVpbGQtdGltZS1wbGFjZWhvbGRlci0zMmJ5dGVzISE="
ENV NODE_ENV=production

RUN npm run db:generate --workspace web \
 && npm run build --workspace web


# ---------------------------------------------------------------------------
# runtime
# ---------------------------------------------------------------------------
FROM base AS runtime
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0

# A dedicated account with a FIXED uid/gid. The volume mounted at STORAGE_DIR
# is chowned to this exact id in compose; leaving it to whatever the base image
# happens to assign is how "EACCES on upload" appears three deploys later.
RUN groupadd --system --gid 10001 jobfill \
 && useradd  --system --uid 10001 --gid jobfill --home /app jobfill

# `output: 'standalone'` emits its own minimal node_modules and server.js, but
# does NOT copy .next/static or public — those are served by the same process
# and must be placed by hand, or every stylesheet and script 404s.
COPY --from=build --chown=jobfill:jobfill /app/web/.next/standalone ./
COPY --from=build --chown=jobfill:jobfill /app/web/.next/static     ./web/.next/static
COPY --from=build --chown=jobfill:jobfill /app/web/public           ./web/public

# Needed at RUNTIME, not just at build: migrate deploy, db:invariants,
# seed:admin, audit:reseal and the sweeper all run inside this image, and the
# scripts import shared/seal-core.mjs — which is why that file lives outside
# web/src/, since standalone does not carry the src tree.
COPY --from=build --chown=jobfill:jobfill /app/web/prisma   ./web/prisma
COPY --from=build --chown=jobfill:jobfill /app/web/scripts  ./web/scripts
COPY --from=build --chown=jobfill:jobfill /app/web/shared   ./web/shared
COPY --from=build --chown=jobfill:jobfill /app/web/package.json ./web/package.json

# Prisma CLI + client for the migration entrypoint.
COPY --from=deps --chown=jobfill:jobfill /app/node_modules/prisma        ./node_modules/prisma
COPY --from=deps --chown=jobfill:jobfill /app/node_modules/@prisma       ./node_modules/@prisma
COPY --from=build --chown=jobfill:jobfill /app/node_modules/.prisma      ./node_modules/.prisma

COPY --chown=jobfill:jobfill deploy/entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh

RUN mkdir -p /data/storage && chown -R jobfill:jobfill /data
ENV STORAGE_DIR=/data/storage

USER jobfill
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.status===200?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["node", "web/server.js"]
