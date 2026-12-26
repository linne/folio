ARG NODE_IMAGE=public.ecr.aws/docker/library/node:24-bookworm-slim@sha256:57701ab7c5e907b8a28c043c4ae5dad66156fc2016bc05602f07d688cf2c0202
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts --omit=dev
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
RUN npm ci --no-audit --no-fund --ignore-scripts
COPY client/shared client/shared
COPY client/private client/private
COPY scripts/build.mjs scripts/build.mjs
RUN npm run build:private
FROM ${NODE_IMAGE}
RUN if [ ! -s /etc/ssl/certs/ca-certificates.crt ]; then mkdir -p /etc/ssl/certs; node -p "require('tls').rootCertificates.join('\\n')" > /etc/ssl/certs/ca-certificates.crt; fi
RUN sed -i 's|http://deb.debian.org|https://deb.debian.org|g' /etc/apt/sources.list.d/debian.sources && apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/* && install -d -o node -g node -m 700 /data
WORKDIR /app
ENV NODE_ENV=production FOLIO_CONTAINER=1
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist/private ./dist/private
COPY --chown=node:node package.json LICENSE THIRD_PARTY_NOTICES.txt ./
COPY --chown=node:node scripts/backup.mjs scripts/backup.mjs
COPY --chown=node:node server server
COPY --chown=node:node client/shared/model.ts client/shared/model.ts
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["curl","-fsS","-o","/dev/null","http://127.0.0.1:3000/health"]
CMD ["node","server/main.ts"]
