# Itinerary Docs

A standalone itinerary editor. A traveller creates a trip, or pastes JSON produced by an external agent, edits the day-by-day plan and reopens it later at the same URL.

Built with Next.js (App Router), TypeScript and npm. The app runs locally.

## Setup

Requires Node.js 20.9 or newer.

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

## Roadmap

1. **Phase 1 (this MVP)**: create or import a trip, edit days and stops, reopen by URL.
2. **Phase 2**: collaboration.
3. **Phase 3**: AI review.
