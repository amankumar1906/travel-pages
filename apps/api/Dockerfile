# The API service. Build from the repository root:
#   docker build --file apps/api/Dockerfile --tag itinerary-api .
#
# Node 22.18+ runs the TypeScript source directly, so there is no compile step.

FROM node:22-slim AS deps
WORKDIR /app
# Every workspace manifest, so the lockfile resolves. Only the API's
# production dependencies are installed.
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/schema/package.json packages/schema/package.json
RUN npm ci --omit=dev --workspace @itinerary/api --workspace @itinerary/schema

FROM node:22-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4000
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY packages/schema packages/schema
COPY apps/api apps/api
USER node
EXPOSE 4000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "apps/api/src/server.ts"]
