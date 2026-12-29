ARG NODE_IMAGE=public.ecr.aws/docker/library/node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
ARG RUNTIME_IMAGE=public.ecr.aws/docker/library/buildpack-deps:bookworm-curl@sha256:cd11f7acb225fde8cc209fcd43d870a61a0a77cddaa7928c7f8a849ebf1c6387
FROM ${NODE_IMAGE} AS runtime
# Production dependencies are JavaScript only. Both build stages run natively.
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts --omit=dev
FROM --platform=$BUILDPLATFORM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY client/shared client/shared
COPY client/private client/private
COPY scripts/build.mjs scripts/build.mjs
RUN npm run build:private && install -d -m 700 /empty-data
# Pick the target architecture's Node and curl without executing foreign code.
FROM ${RUNTIME_IMAGE}
LABEL org.opencontainers.image.source="https://github.com/linne/folio" org.opencontainers.image.licenses="MIT"
COPY --from=runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=runtime /usr/local/LICENSE /usr/local/LICENSE
COPY --from=build --chown=1000:1000 /empty-data /data
WORKDIR /app
ENV NODE_ENV=production FOLIO_CONTAINER=1
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build --chown=1000:1000 /app/dist/private ./dist/private
COPY --chown=1000:1000 package.json LICENSE THIRD_PARTY_NOTICES.txt ./
COPY --chown=1000:1000 scripts/backup.mjs scripts/backup.mjs
COPY --chown=1000:1000 server server
COPY --chown=1000:1000 client/shared/model.ts client/shared/model.ts
COPY --chown=1000:1000 client/shared/v2/ranker.ts client/shared/v2/domain.ts client/shared/v2/
COPY --chown=1000:1000 client/private/collection.ts client/private/collection.ts
COPY --chown=1000:1000 docs/openapi.yaml docs/openapi.yaml
USER 1000:1000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["curl","-fsS","-o","/dev/null","http://127.0.0.1:3000/api/health"]
CMD ["node","server/main.ts"]
