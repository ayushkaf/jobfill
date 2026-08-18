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
# ONE node_modules, at the root. npm workspaces HOISTS every dependency into
# the root tree and does not create a per-workspace one — `web/node_modules` is
# an empty directory locally and does not exist at all in the install stage.
# An earlier version copied it too and the build failed with
# "/app/web/node_modules: not found" on the very first run.
COPY --from=deps /app/node_modules ./node_modules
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
# These two MUST DIFFER, even as throwaway placeholders. NODE_ENV=production is
# set below, and in production `inspectSealEnv` treats an audit seal key equal
# to the session key as a hard error — the two exist precisely so that rotating
# sessions during an incident does not invalidate the audit trail. Setting both
# to the same string failed the build during Next's "collecting page data"
# phase, which executes server modules and therefore validates the environment.
# Neither value reaches the runtime image; compose supplies the real secrets.
ENV JWT_SECRET="build-time-placeholder-SESSION-key-not-used-at-runtime-0000"
ENV AUDIT_SEAL_SECRET="build-time-placeholder-SEAL-key-must-differ-1111111111"
ENV ENCRYPTION_KEY="YnVpbGQtdGltZS1wbGFjZWhvbGRlci0zMmJ5dGVzISE="
ENV NODE_ENV=production

RUN npm run db:generate --workspace web \
 && npm run build --workspace web


# ---------------------------------------------------------------------------
# clideps — the dependency tree the runtime SCRIPTS need, minus dev-only bulk.
#
# The entrypoint runs `prisma migrate deploy` and `db-invariants`, so the image
# needs the Prisma CLI. Cherry-picking `node_modules/prisma` alone does not
# work: the CLI has its own transitive dependencies (it failed on `effect`,
# required via @prisma/config), and the CLI is a devDependency so
# `npm ci --omit=dev` would not install it either.
#
# So: take the whole installed tree and delete what is provably dev-only.
# @embedded-postgres alone is ~100 MB of PostgreSQL binaries used solely by
# scripts/pg-local.mjs for local parity testing, and must never ship.
# Pruning happens HERE, in an intermediate stage, because deleting in a later
# layer would not shrink the image — layers only add.
# ---------------------------------------------------------------------------
FROM deps AS clideps
RUN rm -rf \
      node_modules/@embedded-postgres \
      node_modules/embedded-postgres \
      node_modules/jsdom \
      node_modules/esbuild \
      node_modules/@esbuild \
      node_modules/typescript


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
# CLI dependency tree FIRST, then standalone over the top: where the two
# collide, the modules Next actually traced for the server must win.
COPY --from=clideps --chown=jobfill:jobfill /app/node_modules ./node_modules
COPY --from=build --chown=jobfill:jobfill /app/web/.next/standalone ./
COPY --from=build --chown=jobfill:jobfill /app/web/.next/static     ./web/.next/static
# NO `public/` copy: this app has no web/public directory. Styling comes from
# globals.css (bundled) and there are no static assets on disk, so the standard
# Next-in-Docker recipe's public copy fails the build with "not found".
#
# IF YOU EVER ADD web/public/ (a logo, a favicon, robots.txt), restore this:
#   COPY --from=build --chown=jobfill:jobfill /app/web/public ./web/public
# Without it those files work locally and 404 in production, which is a
# genuinely annoying way to find out.

# Needed at RUNTIME, not just at build: migrate deploy, db:invariants,
# seed:admin, audit:reseal and the sweeper all run inside this image, and the
# scripts import shared/seal-core.mjs — which is why that file lives outside
# web/src/, since standalone does not carry the src tree.
COPY --from=build --chown=jobfill:jobfill /app/web/prisma   ./web/prisma
COPY --from=build --chown=jobfill:jobfill /app/web/scripts  ./web/scripts
COPY --from=build --chown=jobfill:jobfill /app/web/shared   ./web/shared
COPY --from=build --chown=jobfill:jobfill /app/web/package.json ./web/package.json

# The GENERATED client, last, so it beats anything the copies above brought in.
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
