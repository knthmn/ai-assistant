# syntax=docker/dockerfile:1

ARG NODE_VERSION=26.12.0

FROM node:${NODE_VERSION}-trixie-slim AS base

ARG PNPM_VERSION=12.10.1

RUN npm install -g pnpm@${PNPM_VERSION} && npm cache clean --force

ENV pnpm_config_store_dir=/pnpm-store

WORKDIR /app

FROM base AS deps

COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY packages/web/package.json packages/web/
COPY patches patches
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
  pnpm install --frozen-lockfile --ignore-scripts

FROM deps AS build

COPY . .
WORKDIR /app/packages/web
RUN pnpm run postinstall

ARG VITE_ORIGIN
RUN test -n "${VITE_ORIGIN}" || { echo "Set the VITE_ORIGIN build argument" >&2; exit 1; }
RUN NODE_ENV=production VITE_ORIGIN=${VITE_ORIGIN} node_modules/.bin/vp build

FROM base AS runtime

RUN case "$(dpkg --print-architecture)" in \
      amd64) qemu=qemu-system-x86 ;; \
      arm64) qemu=qemu-system-arm ;; \
      *) echo "unsupported architecture" >&2; exit 1 ;; \
    esac \
  && apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    ca-certificates openssh-client tini qemu-utils ${qemu} \
  && rm -rf /var/lib/apt/lists/*

COPY --link --from=deps /app/node_modules /app/node_modules
COPY --link --from=deps /app/packages/web/node_modules /app/packages/web/node_modules
COPY --link --from=build --exclude=node_modules --exclude=packages/*/node_modules /app /app

ARG VITE_ORIGIN
ENV NODE_ENV=production \
  VITE_ORIGIN=${VITE_ORIGIN} \
  DATA_DIR=/data \
  PORT=3000 \
  pnpm_config_verify_deps_before_run=false

WORKDIR /app/packages/web
USER node
EXPOSE 3000
ENTRYPOINT ["tini", "--"]
CMD ["node", ".output/server/index.mjs"]

FROM runtime AS sandbox-builder

USER root
RUN apt-get update \
  && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
    cpio docker-cli e2fsprogs lz4 \
  && rm -rf /var/lib/apt/lists/*
USER node
CMD ["node", "src/server/sandbox/buildImage.ts"]

FROM runtime AS app
