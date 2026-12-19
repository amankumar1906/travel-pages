# Itinerary Docs

A standalone itinerary editor. A traveller creates a trip, or pastes JSON produced by an external agent, edits the day-by-day plan and reopens it later at the same URL.

Built with Next.js (App Router), TypeScript and npm. The app runs locally.

## Setup

Requires Node.js 22.12 or newer.

```bash
npm install
```

```bash
npm run dev
```

Then open http://localhost:3000.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run build` | Create a production build |
| `npm start` | Serve the production build |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Generate route types and run the TypeScript compiler |
| `npm test` | Run the unit tests, then the browser tests |
| `npm run test:unit` | Run the unit tests for the trip schema, dates and editor model |
| `npm run test:e2e` | Build, then run the browser tests at a desktop and a phone size |

## Tests

The browser tests use Playwright with Chromium. Install the browser once:

```bash
npx playwright install chromium
```

```bash
npm test
```

## Roadmap

1. **Phase 1 (this MVP)**: create or import a trip, edit days and stops, reopen by URL.
2. **Phase 2**: collaboration.
3. **Phase 3**: AI review.
