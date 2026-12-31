# syntax=docker/dockerfile:1
#
# API image: compiled NestJS output plus the production dependency tree and the
# generated Prisma client. The image runs the compiled `main.js` and the media
# worker; it does not run migrations. Migrations are a separate one-shot service
# in the compose file so that they always complete before the API accepts
# traffic (see `migrate`).

# --- build stage -------------------------------------------------------------
FROM node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070 AS node-bin
FROM node-bin AS build

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
RUN corepack enable

# Prisma shells out to `openssl version` to decide which query-engine binary to
# generate. The slim base ships the OpenSSL 3 runtime library that Node links
# against, but not the `openssl` binary, so detection silently falls back to
# "openssl-1.1.x" and generates an engine the image cannot load. The symptom is
# confusing because generation succeeds and the failure only appears at runtime
# as "could not locate the Query Engine for runtime debian-openssl-3.0.x".
# Installing the binary makes detection correct and is Prisma's documented fix
# for Docker.
RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && openssl version

WORKDIR /repo

# Install with the lockfile first so dependency layers cache independently of
# application source.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json .npmrc* ./
COPY apps/api/package.json apps/api/
COPY apps/admin/package.json apps/admin/
COPY apps/web/package.json apps/web/
COPY e2e/package.json e2e/
COPY packages/contracts/package.json packages/contracts/
COPY packages/seo-metadata/package.json packages/seo-metadata/
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

# `@iranyaragh/contracts` is a type-only workspace package (it ships no runtime
# build output), so the API compiles against its source and never requires it at
# runtime. Copying the workspace sources here is therefore only needed for the
# compiler's type resolution.
COPY packages/contracts packages/contracts
COPY packages/seo-metadata packages/seo-metadata
COPY apps/api apps/api

# `prisma generate` writes the client into node_modules, and a generated client
# is not part of the lockfile. Snapshot it first, because `pnpm deploy` below
# prunes /repo and would take the generated client with it. A missing glob makes
# `cp` fail, so an ungenerated client stops the build here.
RUN set -eu; \
    pnpm --filter @iranyaragh/api prisma:generate; \
    rm -rf /tmp/generated-prisma-client; \
    cp -r /repo/node_modules/.pnpm/@prisma+client@*/node_modules/.prisma /tmp/generated-prisma-client; \
    test -d /tmp/generated-prisma-client/client

RUN pnpm --filter @iranyaragh/api build

# Re-resolve the dependency tree for the runtime stage only, so devDependencies
# and the other workspaces stay out of the shipped image. `--legacy` is required
# because this workspace does not use injected workspace packages.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm --filter @iranyaragh/api deploy --legacy --prod /out

# Put the generated client back into the deployed tree. Without this the image
# builds fine and then throws MODULE_NOT_FOUND on the first query, so a missed
# match fails here instead. The destination is the pnpm store path because both
# trees come from the same lockfile.
RUN set -eu; \
    for dest in /out/node_modules/.pnpm/@prisma+client@*/node_modules; do \
        rm -rf "$dest/.prisma"; \
        cp -r /tmp/generated-prisma-client "$dest/.prisma"; \
    done; \
    test -d /out/node_modules/.pnpm/@prisma+client@*/node_modules/.prisma/client

# --- runtime stage -----------------------------------------------------------
FROM ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd AS node-runtime
COPY --from=node-bin /usr/local/bin/node /usr/local/bin/node
RUN --mount=type=bind,source=infrastructure/docker/node-runtime.sh,target=/tmp/node-runtime.sh \
    sh /tmp/node-runtime.sh

FROM node-runtime AS runtime
# Highlight MP4 processing shares the existing media worker. No additional service.
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && ffmpeg -version && ffprobe -version
ENV NODE_ENV=production
# `tini` reaps zombies and forwards SIGTERM, so `docker stop` reaches Nest and
# lets in-flight requests finish instead of being cut off.

WORKDIR /app

COPY --from=build --chown=node:node /out/node_modules ./node_modules
COPY --from=build --chown=node:node /repo/apps/api/dist ./dist
COPY --from=build --chown=node:node /repo/apps/api/prisma ./prisma
COPY --from=build --chown=node:node /repo/apps/api/package.json ./package.json
COPY --from=build --chown=node:node /repo/apps/api/scripts ./scripts

# The Prisma query engine is a native binary linked against OpenSSL, and the
# only way to know the image actually ships a loadable engine is to resolve the
# engine for this platform the way Prisma does. Checking that the client class
# merely exports is not enough: that passed while the image was still broken.
#
# Prisma maps the OpenSSL major version found on the host to a binary target
# named debian-openssl-<major>.0.x, so derive the expected file from the libssl
# that is actually installed and require an exact match. If generation silently
# falls back to a different OpenSSL, the build fails here instead of the
# container crash-looping on the first query.
COPY --chown=node:node infrastructure/docker/verify-prisma-engine.mjs ./verify-prisma-engine.mjs
RUN --network=none node ./verify-prisma-engine.mjs \
    && node -e "require('sharp'); require('argon2'); require('@prisma/client')" \
    && rm ./verify-prisma-engine.mjs

# Run unprivileged as uid 1000.
USER node

EXPOSE 4000

# Liveness only: the API process is up. Readiness (which also checks Postgres
# and Redis) is verified by the compose healthcheck against /health/ready.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||4000)+'/api/v1/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/src/main.js"]

# --- migrate stage -----------------------------------------------------------
# Preserve the locked CLI and its transitive dependencies without copying the
# entire workspace installation, package managers or the build user's home.
FROM build AS migration-files
RUN --network=none --mount=type=bind,source=infrastructure/docker/stage-prisma.mjs,target=/tmp/stage-prisma.mjs \
    node /tmp/stage-prisma.mjs /migrate

FROM node-runtime AS migrate
WORKDIR /repo/apps/api
COPY --from=migration-files /migrate/ /repo/
COPY --from=build /repo/apps/api/prisma ./prisma
COPY --from=build /repo/apps/api/prisma.config.mjs ./prisma.config.mjs
USER node
# Exercise the actual schema engine offline. No database connection or writes.
RUN --network=none DATABASE_URL=postgresql://fixture@localhost/fixture \
    node node_modules/prisma/build/index.js migrate diff --from-empty --to-schema-datamodel prisma/schema.prisma --script >/dev/null
CMD ["node", "node_modules/prisma/build/index.js", "migrate", "deploy"]
