# Local development

[Travel Pages](../README.md)

## Run with Docker

Run PostgreSQL and the Fastify image locally at http://localhost:3000.

```bash
docker compose --profile app up --build
```

Compose exposes the app on port 3000 and PostgreSQL on port 5432. Run `docker compose --profile app down` to stop both and keep the data. The default container setup supplies only the database connection. To enable Azure services locally, use the Node.js setup below.

## Run with Node.js

Use Node.js 22.18 or newer. From the repository root, install dependencies and start the local PostgreSQL 16 container.

```sh
npm ci
npm run db:up
cp -n apps/api/.env.example apps/api/.env
npm run dev
```

Open http://localhost:3000. Fastify applies migrations at startup and restarts when backend files change. Vite watches the React code and rebuilds the assets on disk. Refresh the browser to pick up frontend changes.

If you already have PostgreSQL 16, skip `npm run db:up` and set `DATABASE_URL` in `apps/api/.env` before starting the server.

## Configuration

| Variable | Used by | Default | Meaning |
| --- | --- | --- | --- |
| `DATABASE_URL` | API | none, required | PostgreSQL connection string |
| `DATABASE_SSL` | API | `disable` | Set to `require` for managed databases such as Azure Database for PostgreSQL |
| `HOST`, `PORT` | API | `127.0.0.1`, `3000` | Where Fastify listens |
| `MIGRATE_ON_START` | API | `true` | Apply pending migrations before listening |
| `LOG_LEVEL` | API | `info` | Log verbosity |

### Optional Azure services

Configure these server-only variables on Fastify. For local development use `apps/api/.env`.

| Variable | Value |
| --- | --- |
| `AZURE_OPENAI_ENDPOINT` | Azure OpenAI resource URL without a path |
| `AZURE_OPENAI_DEPLOYMENT` | Model deployment name. The hosted app uses `trip-review` with GPT-6.2 Sol and structured Responses output. |
| `AZURE_OPENAI_API_KEY` | Azure OpenAI key, supplied as a Container Apps secret reference |
| `AZURE_MAPS_KEY` | Azure Maps key, supplied as a Container Apps secret reference |

See [operations](operations.md) for the dashboard credentials and [Azure deployment](../infra/azure/README.md) for hosting.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Run Fastify and watch for browser asset changes |
| `npm run db:up` / `npm run db:down` | Start or stop the local PostgreSQL container |
| `npm run db:migrate` | Apply pending SQL migrations without starting the API |
| `npm run build` | Build static browser assets |
| `npm start` | Serve the built site, API and WebSockets with Fastify |
| `npm run lint` | Run ESLint on the web app |
| `npm run typecheck` | Type-check every package and the browser tests |
| `npm test` | Run all three test suites below |
| `npm run test:unit` | Unit tests for shared logic, browser code and Fastify services |
| `npm run test:api` | API tests against a real PostgreSQL database |
| `npm run test:e2e` | Browser tests against the real API and database, at a desktop and a phone size |

## Tests

Start the Compose database with `npm run db:up` and install Chromium once. Browser tests mock planner requests and need no Azure credentials.

```sh
npx playwright install chromium
npm test
```

The tests use their own databases, `itinerary_test` and `itinerary_e2e`, which the compose file creates. Set `TEST_DATABASE_URL` or `E2E_DATABASE_URL` to use databases elsewhere.

| Suite | Where | What it proves |
| --- | --- | --- |
| Unit | `packages/`, `apps/web/src`, `apps/api/src` | The schema accepts the handoff example and points to each faulty field. Date handling, editor actions, autosave, three-way merging and interrupted or invalid AI output are tested in isolation. |
| API | `apps/api/test` | Create, load and replace against PostgreSQL. Concurrent approvals allow only one writer to save the plan and thread. Invalid input is rejected with field paths and stores nothing. Migrations apply once, even when started concurrently. A stopped database gives `503`. [live.test.ts](../apps/api/test/live.test.ts) starts two API instances against one database and checks room isolation, presence, saved chat and version delivery. |
| Browser | `e2e` | Desktop and phone layouts. [draft.spec.ts](../e2e/draft.spec.ts) covers confirmation, watching a shared generation, pause and recovery. [live.spec.ts](../e2e/live.spec.ts) covers two visitors editing, conflicting saves, chat and reconnects. [handoff.spec.ts](../e2e/handoff.spec.ts) imports the example, moves lunch to 13:30, reopens the URL in a fresh browser, creates a second trip by hand, checks the two stay separate, and rejects invalid JSON. [chat.spec.ts](../e2e/chat.spec.ts) checks shared previews, discard, approval, undo and stale writes across browsers. [restart.spec.ts](../e2e/restart.spec.ts) kills the API mid-session, shows the save failure, then restarts the server and finds every edit still there. |
