# Laxe Lore server. Build from the repo root:
#   docker build -t laxelore-server -f apps/server/deploy/Dockerfile .
FROM node:24-alpine AS deps
WORKDIR /repo
RUN npm install -g pnpm@12 && pnpm --version
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/protocol/package.json packages/protocol/
COPY apps/server/package.json apps/server/
COPY apps/client/package.json apps/client/
RUN pnpm install --frozen-lockfile --prod --filter "@laxelore/server..."

FROM node:24-alpine AS client
WORKDIR /repo
RUN npm install -g pnpm@12 && pnpm --version
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/protocol packages/protocol
COPY apps/client apps/client
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile --filter "@laxelore/client..." && pnpm --filter @laxelore/client build

FROM node:24-alpine AS runtime
ENV NODE_ENV=production PORT=7100
WORKDIR /repo
COPY --from=deps /repo /repo
COPY packages/protocol packages/protocol
COPY apps/server/src apps/server/src
COPY apps/server/drizzle apps/server/drizzle
COPY apps/server/tsconfig.json apps/server/
COPY --from=client /repo/apps/client/dist apps/client/dist
WORKDIR /repo/apps/server
USER node
EXPOSE 7100
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- "http://127.0.0.1:${PORT}/health" >/dev/null || exit 1
CMD ["node_modules/.bin/tsx", "src/main.ts"]
