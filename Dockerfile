# Build from the repository root. Only Fastify runs in the final image.
FROM node:24-slim AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/schema/package.json packages/schema/package.json
COPY packages/shared/package.json packages/shared/package.json

FROM manifests AS frontend
COPY tsconfig.base.json ./
RUN npm ci -w @itinerary/web -w @itinerary/shared -w @itinerary/schema
COPY packages/schema packages/schema
COPY packages/shared packages/shared
COPY apps/web apps/web
RUN npm run build -w @itinerary/web

FROM manifests AS runtime
RUN npm ci --omit=dev -w @itinerary/api -w @itinerary/shared -w @itinerary/schema && npm cache clean --force
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
COPY packages packages
COPY apps/api/src apps/api/src
COPY apps/api/migrations apps/api/migrations
COPY --from=frontend /app/apps/web/dist apps/web/dist
USER node
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:' + process.env.PORT + '/readyz').then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "apps/api/src/server.ts"]
