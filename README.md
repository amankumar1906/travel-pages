# Travel Pages

Plan a trip with Travelbot, start with blank days or import JSON. Send the trip link to your group and edit the same day-by-day plan together.

Try the four-day Kyoto itinerary at `/example`. Edits to the example stay in the browser until **Save a copy** creates a new trip. Saved trips autosave. Anyone with the link can read the conversation, edit the trip and approve or discard suggestions. Share the link only with your group.

Use **Trip options** (••• on the cover) to change the cover or delete a saved itinerary. Anyone with the link can permanently delete the trip and its chats for the whole group. Confirm the trip name before deleting. A new edit invalidates an open confirmation and connected screens close the deleted trip.

The board opens with up to four days side by side. If days are offscreen, use the arrows to slide one column at a time or **View all days** to zoom out. The day tabs, arrows and horizontal scrollbar disappear when every day fits. Choose **Day view** to return to the selected day. A short tip introduces zoom the first time you open a longer trip.

Select a day heading to zoom in on it, or click the percentage to reset to 100%. Pinch, use the + and − controls or scroll with Ctrl or ⌘ held down to zoom. Drag the background or hold Space and drag to pan. Your view stays local to the tab.

Drag a stop to reorder it or move it to another day. On a phone, swipe between days or drag a handle onto a day tab. With the keyboard, focus the handle, press Space, move with the arrow keys and press Enter. Escape cancels. The app saves the final position and keeps the stop’s time and notes.

The trip has one panoramic cover. Older documents use their first saved day photo until a trip cover is chosen. Their original day photos stay in the document for compatibility. **Change cover** offers a [gallery](apps/web/PHOTOS.md), an upload, a reset and a way to remove the photo. The browser crops and compresses each upload before saving a small JPEG or WebP in the trip document. Each cover is limited to 95,000 characters and the whole request to 1,000,000 bytes. Gallery choices use a short ID.

Click a stop to edit its name, time, address and notes in a dialog. Save commits the draft. Escape or Cancel discards it. Each connector between two stops opens travel options. Dragging, deleting or changing a location clears travel details only for broken connections. Undo restores the original stops and travel details. **Export PDF** downloads the current plan as an A4 document in the browser.

## Play trip

Search **Address** in a stop or overnight stay and choose a result, or select **Drop a pin** to mark a meeting point. A city match only centers the map. You can save free text at any time and revisit unpinned stops under **Trip checks → Check locations**. Changing an address clears its pin. In **Check locations**, select up to 12 stops or stays and choose **Find and add pins**. Only names and addresses are sent for matching. The results save together and can be undone. Ambiguous matches stay editable.

The shared trip can store a `pin` with numeric `lat` and `lon` and a `source` of `search`, `manual` or `auto`. Map tools use saved points before looking up an address. The server keeps these coordinates out of model prompts. Search uses `POST /api/places` with the search text and optional nearby stop context. Older tabs must refresh before saving changes that could remove pins.

Open [the Kyoto example](https://itinerary-web.blackbush-234f04fb.westus3.azurecontainerapps.io/example) and press **Play trip** on the cover. Choose **All days** to see the whole route, pick a day, or pause the tour and explore the map. Select the current stop card to return to it on the board. Escape closes the player. With reduced motion enabled playback starts paused at the first stop.

This is a private preview of the board as you opened it. Your group can keep editing. The board catches up after you close the player. Playback never writes to the trip or chat. The browser loads MapLibre on demand and sends one request to `POST /api/play-trip` with stop and accommodation names, addresses, pins and travel modes. Notes, trip ID, photos and conversations stay out of the request. Preview up to 100 activities and 31 days per trip. Overnight stays do not count against the activity limit.

Each day except the last has an optional **Add stay** placeholder. Choose **Same as last night** to reuse a confirmed stay and its pin. Select a stay for one or more nights, with optional travel modes to the hotel and to the first stop the next morning. Choose overnight travel for a direct transfer such as a sleeper train. The shared document and PDF keep these plans separate from activities.

The map shifts from daylight to evening on the way to a stay, shows a crescent over the hotel and lifts into sunrise before leaving. The lighting follows playback time, including seeks, and does not predict local sunrise or sunset. A blank night keeps the day transition without drawing an assumed journey. Trip checks flags missing journeys between stops and likely overnight transfers. When both stops are pinned, a gap of at least 80 km in a straight line prompts a transfer question. Otherwise address labels provide a rough hint. Blank local stays are optional and create no review item. These hints never block editing, sharing, export or playback.

- Solid blue follows a walking or driving path. When a mode is missing the player suggests walking for short distances or driving for longer ones. It leaves the saved mode alone. Paths can start or end at a nearby street entrance.
- Dots indicate an illustrative connection, including flights, trains, transit and legs with no verified route. Missing locations keep their place in the stop sequence without a pin. If WebGL or map data is unavailable you can still step through the stops.
- Fastify handles Azure Maps geocoding, route geometry, map tiles and attribution using `AZURE_MAPS_KEY`. In central Kyoto a local pedestrian graph fills gaps in Azure coverage. It uses A* to find a short path along mapped streets and trails. [Data, license and limitations](packages/kyoto/kyoto.txt) · [Rebuild the graph](tools/build-kyoto.py). This preview cannot verify opening hours, restrictions or closures.
- An elapsed-time timeline drives the camera and draws the route on a canvas using the current map projection. The marker follows cumulative distance so extra points on a bend do not change its speed. Pausing, changing days and restarting the tour reuse the same in-memory path. No timer fetches itinerary data.

## Plan with Travelbot

Choose **Create itinerary → Plan with Travelbot**. Describe the destination, dates and anything that matters to you. The status follows the outline as it arrives, from checking dates to preparing the day headings and summary. Travelbot asks for missing details. Confirm the summary with **Build itinerary** or send a correction before generating. The summary and original conversation carry over to the saved trip.

The server validates the outline and creates the dated board and conversation together. The initiating tab requests up to three days per Azure response. Each day starts location and route checks as soon as its stops arrive, so checks and repairs can overlap across the batch. The server releases completed days in order. The browser saves each day, its explanation and the next day number atomically. The next request includes prior stops to reduce repetition. Generated trips cover 1–14 days and up to four stops per day. Open **Plans to keep** to check the bookings and must-see stops before starting. Send a correction if anything is missing.

Before saving each day, the server looks up the places, checks walking or driving times where possible, and allows time for each visit. Fixed times stay put. A flexible stop can move up to 90 minutes. The server can swap two adjacent optional visits when a measured alternative saves at least 20 minutes and 20% of that day's travel time. It can also request one targeted correction for a missing address or a schedule conflict, then check the result again. Only stops with verified pins are saved by the planner. Travelbot checks an address correction first, then a nearby alternative for optional visits. If one optional location still cannot be matched, it can leave that time open when at least two mapped visits remain and any new connection can be verified. The day explanation records the change. Missing confirmed stops or unresolved locations that cannot be handled safely pause the draft for a retry. Completed days remain saved.

The board shows one live status line. Open Travelbot for a summary and expand **Day-by-day checks** for details. When a route is unavailable or uses another mode, the planner keeps an estimate. Check opening hours and service schedules separately. The server logs counts, travel-time totals, changed slot indexes and repair outcomes without names, addresses, times of day or coordinates.

Other tabs see the saved days arrive. Opening a link never starts an AI call. **Pause** cancels generation. After an interruption, **Resume planning** starts at the first incomplete day and **Keep this itinerary** leaves the rest blank for manual editing. Two simultaneous resumes may both begin generating, but only a save against the current version can commit.

## Trip checks and Travelbot

**Trip checks** sits beside the share button. Timing warnings appear locally as you edit. Choose **Run AI review** to check the schedule and look up a forecast. You can approve an addition or move, discard a suggestion, or choose **Ask Travelbot** to prepare a question about that finding. Open Travelbot from the bottom right at any time. **Export PDF** sits at the right end of the day tabs or beside the last heading when all days fit.

**Travelbot** is available from the start. Ask “Find the best time to add Ginkaku-ji” or “Could we reorder day two to cut down on backtracking?” Use the three dots on a stop to ask about the place, alternatives, timing or food nearby. These shortcuts fill an editable draft. You choose when to send.

In a saved trip, ask “Is the Getty Center open on April 6, 2027?” Travelbot can check the web for hours, admission, closures, entry requirements and other changing travel facts. Choose a source below its answer to open the original page. If a search returns no usable citations, Travelbot says it could not verify the answer. Initial plans, trip checks and attached tickets do not run web searches. Weather and travel times still use Azure Maps.

Paste a booking confirmation or choose **Attach ticket** in Travelbot for a PDF, JPEG, PNG or WebP file up to 12 MB. Remove personal details, barcodes and booking codes first. For a PDF, choose one page to attach. A flight ticket can add an airport stop or update an existing placeholder. Check the airport, local date and scheduled time before approving. For a round trip, specify one arrival or departure at a time. Text left in the message box becomes part of the shared conversation.

When Travelbot adds or replaces a mapped stop, it checks the journeys on either side. Approval saves the available walking or driving times with the stop. If a route is unavailable, use the connector to enter it manually. On opening a trip with a previously approved edit, the board can preview up to two missing routes between automatically pinned stops. Select a preview and choose **Save** to include it in the shared plan.

In a long conversation, open **Trip memory** in Travelbot to see saved preferences, requirements, places to avoid and decisions. Everyone on this itinerary shares this memory. **Forget** removes a fact for everyone. It leaves the transcript and original trip brief intact. A newer correction takes priority over older preferences, and the board is authoritative for scheduled stops.

Travelbot proposes one change at a time. Check the fields, position and affected travel connections before choosing **Approve** or **Discard**. Approval saves the edit and conversation together. Discard removes the proposal without changing the plan. **Undo** in the same panel restores the previous plan until another action or reload. A new message replaces a pending proposal. Manual changes to the days clear outdated suggestions while preserving the conversation.

For lodging, ask Travelbot to add a hotel for the whole trip or provide check-in and checkout dates. Review the nights, skipped bookings and any duplicate hotel stops before approval. A December 27–30 stay covers the nights of December 27, 28 and 29. Approval updates the itinerary and never reserves a room. One undo restores the previous plan.

Each saved itinerary has one shared Travelbot thread. New replies and decisions appear for the group after they save. The public example keeps each visitor’s edits and conversation separate until they save a copy.

## Live collaboration

Open a saved link in two browser windows. Click the green online count beside **Trip checks** to open **Trip chat**, change your display name and message the group. The count includes your own connected session. Your browser remembers your name in local storage. Each saved message records the name you used when sending it. Move a pointer over a stop, open its editor and change the time. The other window sees your cursor and an editing outline. Title typing appears immediately. Changes inside a stop dialog stay private until **Save changes**. Guest names are self-chosen and unverified. Anyone with the URL can edit and read both conversations.

1. The browser opens a same-origin WebSocket at `/live/:id` directly to Fastify. The server checks the origin and trip, subscribes before reading the snapshot and sends the current revision and chat history. Each API instance shares one dedicated PostgreSQL `LISTEN` connection across rooms.
2. A save compares its starting revision with the current row. After the transaction commits, a PostgreSQL trigger publishes the trip ID and revision. Every API instance forwards the event only to that trip's sockets. The live subscription fetches a fresh snapshot only when behind. A reconnect retries a missed refresh even when the server revision is unchanged. Position markers from an older revision are hidden to avoid identifying the wrong stop after a move. An open edit, drag or unsaved change defers the refresh.
3. If Alice moves lunch while Ben adds a museum, a stale write returns HTTP 409. The browser compares the starting trip, local edits and latest saved trip. It merges independent changes and retries against the new version. If both change lunch to different times, it asks which value to keep. Imported stops have no permanent IDs, so duplicate names or competing moves can also require a choice. A stale Travelbot proposal cannot auto-merge.
4. Presence is transient. Switching tabs clears the cursor but keeps the editing badge while a stop dialog is open. Closing the dialog or disconnecting clears the badge. Pointer positions are fractions of a card or board, so they work across screen sizes. The browser and API combine rapid pointer movements before broadcasting via PostgreSQL notifications. Group chat uses its own table. Under a per-trip row lock, one transaction inserts a message, keeps the latest 50 and publishes the message. Group messages never enter Travelbot context or change the trip revision. The composer clears a message only when its saved echo returns. If confirmation is lost, the draft stays available. Check the chat before retrying because delivery may already have succeeded.
5. No timer fetches trip, chat or AI state. The server sends a WebSocket ping every 25 seconds to detect dead connections. Each API instance with active rooms also publishes one heartbeat on the notification channel per interval, regardless of visitor count. Other instances remove its remaining visitors after two missed heartbeats, typically 50–75 seconds after a crash. A dropped socket reconnects with exponential backoff and jitter. The new welcome catches up on missed commits. Losing the database listener disconnects local clients so they resynchronize. Autosave waits 800 ms after an edit and retries transient failures at most four times. Unsaved edits live in the tab, so wait for **Saved** before leaving.

The current design targets small groups. Each API instance caps sockets at 256 overall and 32 per itinerary. At larger scale, measure database notification traffic from pointers and move transient presence to a separate broker if it starts competing with saves. Keep version checking in PostgreSQL.

## Private operations dashboard

Open `/ops` directly and sign in with the viewer key. The trip and landing page have no link to it. The dashboard takes a snapshot on open, on a time-window change and when you press **Refresh**. The access cookie lasts eight hours and only applies to the operations API. Sign out after screen sharing.

Set `OPS_TOKEN` on Fastify and the evaluation CLI. Configure a separate `OPS_VIEW_KEY` on Fastify for dashboard access. Use secrets of at least 24 characters, for example the output of `openssl rand -hex 24`. Keep both outside the repo and the keys out of URLs. Azure Container Apps can supply both through secret references. Without a service token the planner skips tracing. Without a viewer key the dashboard stays locked.

- **Overview** counts validated planner, playback and search requests, including unsuccessful responses. The 95th percentile uses the nearest rank among completed requests. Pin coverage and measured routes use returned draft days. A draft request can produce one to three days.
- **Request log** expands a trace by its random ID, also returned in `x-trace-id`. Times include reading the provider response. Overlapping steps share elapsed time. Each trace includes at most 64 steps, plus totals. A stream ending with an error still counts as a failure if HTTP returned 200. Rejected requests above the local rate limit are sampled up to 12 per Fastify replica per minute. Invalid input rejected before tracking and traffic outside these endpoints are excluded.
- **Evaluations** shows checks on actual responses separately from twelve operator-run scenarios. The web case checks for the [Getty Center closure](https://www.getty.edu/news/getty-announces-major-modernization-efforts/) on April 6, 2027, an official citation, exactly one Azure model request and no itinerary edit. The hotel case verifies three nights in one proposal and the correct Mumbai branch. Four test trip memory. They check recall after 30 exchanges, a corrected breakfast time, a rejected park and the current schedule overriding an old meeting time. Standard traces show counts for recent history, estimated tokens, turns summarized and whether the model received any saved facts.

### Inspect a model call

For a quick example, open **Evaluations → Recall a dietary preference → Model calls** on a recent run. Select **Call 1** to see how Travelbot summarized the older messages and **Call 2** to see what reached the answer model. The detour case shows a tool request followed by the evidence returned to the next call.

To follow a new request, sign in to `/ops`, open **Request log** and turn on **Capture my calls**. Use only fictional itineraries in this browser while capture is on. In another tab in the same browser profile, ask Travelbot a question. Once it replies, press **Refresh** in Operations. Expand the row marked **Captured** and choose a numbered **Azure AI** step. The dashboard pairs the request and response by call number even if two calls finish out of order. Model usage counts come from Azure when supplied. The history estimate only covers the recent messages.

Capture is off by default. A separate signed, HttpOnly cookie enables it for this browser for up to 15 minutes, ending on sign-out, manual stop or session expiry. It grants no read access. Anyone with operations access can read the redacted excerpts for 24 hours. Details may contain itinerary information, including prior messages from other travelers and place names. Redaction cannot reliably identify every personal detail. Keep real trips and private information out of demos. Booking requests, including ticket images, are excluded. Captures omit credentials, provider error bodies and private reasoning. Large excerpts are shortened.

New operator-run evaluation cases also save excerpts for 24 hours, apart from bookings. Details are stored separately in `ops_details` and retrieved on demand with a viewer session. Expired details are inaccessible and the next telemetry write removes them. Older rows have no captured text. A malformed or missing journey can fail a check on a completed request. The checks cover specific properties and cannot tell whether a traveler enjoyed the plan.

To evaluate a release, run the following from the matching checkout with the service token supplied through the environment. Use only the trusted Travel Pages deployment as the target. This makes twelve billable planner requests using fictional data. Requests can use Azure OpenAI, Maps and web search. Authenticated synthetic requests have a separate 12-per-minute allowance per Fastify replica and share the 120-per-hour ceiling. They bypass customer telemetry and never create or edit a trip.

```sh
node --test tools/eval-travelbot.test.mjs
node tools/eval-travelbot.mjs https://YOUR-TRAVEL-PAGES-HOST
```

The runner records the commit, case names, verdicts, elapsed times and available trace IDs. A mismatch or unavailable result exits nonzero after the summary uploads. Inspect failures before retrying. **Evaluations** compares the selected run to the previous run. You can pass an explicit deployed Git short SHA after the host if your checkout differs.

After a response finishes, Fastify writes a validated event directly to PostgreSQL. Losing a telemetry write leaves the trip usable. The snapshot table `ops_samples` excludes prompts, answers, filenames, attachments, place names, pins, user IDs and trip IDs. PostgreSQL returns the latest 500 events within the selected window and up to 12 evaluation runs. Snapshot records age out after 14 days and are deleted on the next write.

## Architecture

One Fastify process serves the browser, API and WebSocket connections on port 3000. A trip link loads the React application. The browser requests the saved document at `/api/trips/:id` and joins `/live/:id` on the same host. Only Fastify talks to PostgreSQL, Azure OpenAI and Azure Maps.

| Directory | Responsibilities |
| --- | --- |
| [apps/api/src](apps/api/src) | Start in [server.ts](apps/api/src/server.ts). [app.ts](apps/api/src/app.ts) handles trips and health checks, [live.ts](apps/api/src/live.ts) handles collaboration, and [site.ts](apps/api/src/site.ts) serves the built UI. |
| [apps/api/src/routes](apps/api/src/routes) | HTTP handlers for planning, location search, playback and map tiles. |
| [apps/api/src/planning](apps/api/src/planning) | Travelbot, trip memory, generation, verification, repairs and reviews. |
| [apps/api/src/maps](apps/api/src/maps) | Geocoding, forecasts, walking and driving times, route geometry and map verification. |
| [apps/api/src/ops](apps/api/src/ops) | Dashboard authorization, traces, evaluation checks and storage. |
| [apps/web/src](apps/web/src) | React screens, styles, browser interactions and HTTP clients. Vite builds static files into `apps/web/dist`. |
| [packages/schema](packages/schema) | Shared Zod validation for saved trips, planning, conversations and telemetry. |
| [packages/shared](packages/shared) | Browser-safe request and response types, editing rules and change previews. |
| [packages/kyoto](packages/kyoto) | Walking network, place index and attribution for the example trip. |

## Setup

Requires Node.js 22.18 or newer and a PostgreSQL 16 database. The compose file provides one through Docker.

```bash
npm install
```

```bash
npm run db:up
```

```bash
cp apps/api/.env.example apps/api/.env
```

```bash
npm run dev
```

Open http://localhost:3000. Fastify applies migrations at startup and restarts when backend files change. Vite watches the React code and rebuilds the assets on disk. Refresh the browser to pick up frontend changes.

Without Docker, point `DATABASE_URL` in `apps/api/.env` at any PostgreSQL 16 database.

## Run in containers

Run PostgreSQL and the Fastify image locally at http://localhost:3000.

```bash
docker compose --profile app up --build
```

The [Azure deployment](infra/azure/README.md) uses PostgreSQL Flexible Server and one Container App.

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

The API and browser tests need the compose database running (`npm run db:up`). The browser tests use Playwright with Chromium. Install the browser once:

```bash
npx playwright install chromium
```

```bash
npm test
```

The tests use their own databases, `itinerary_test` and `itinerary_e2e`, which the compose file creates. Set `TEST_DATABASE_URL` or `E2E_DATABASE_URL` to use databases elsewhere.

What the suites cover:

| Suite | Where | What it proves |
| --- | --- | --- |
| Unit | `packages/`, `apps/web/src`, `apps/api/src` | The schema accepts the handoff example and points to each faulty field. Date handling, editor actions, autosave, three-way merging and interrupted or invalid AI output are tested in isolation. |
| API | `apps/api/test` | Create, load and replace against PostgreSQL. Concurrent approvals allow only one writer to save the plan and thread. Invalid input is rejected with field paths and stores nothing. Migrations apply once, even when started concurrently. A stopped database gives `503`. [live.test.ts](apps/api/test/live.test.ts) starts two API instances against one database and checks room isolation, presence, saved chat and version delivery. |
| Browser | `e2e` | Desktop and phone layouts. [draft.spec.ts](e2e/draft.spec.ts) covers confirmation, watching a shared generation, pause and recovery. [live.spec.ts](e2e/live.spec.ts) covers two visitors editing, conflicting saves, chat and reconnects. [handoff.spec.ts](e2e/handoff.spec.ts) imports the example, moves lunch to 13:30, reopens the URL in a fresh browser, creates a second trip by hand, checks the two stay separate, and rejects invalid JSON. [chat.spec.ts](e2e/chat.spec.ts) checks shared previews, discard, approval, undo and stale writes across browsers. [restart.spec.ts](e2e/restart.spec.ts) kills the API mid-session, shows the save failure, then restarts both servers and finds every edit still there. |

## Configuration

| Variable | Used by | Default | Meaning |
| --- | --- | --- | --- |
| `DATABASE_URL` | API | none, required | PostgreSQL connection string |
| `DATABASE_SSL` | API | `disable` | Set to `require` for managed databases such as Azure Database for PostgreSQL |
| `HOST`, `PORT` | API | `127.0.0.1`, `3000` | Where Fastify listens |
| `MIGRATE_ON_START` | API | `true` | Apply pending migrations before listening |
| `LOG_LEVEL` | API | `info` | Log verbosity |

## API

| Request | Result |
| --- | --- |
| `POST /api/trips` | Validates the document and stores it under a UUID the database generates. `201` with `{ id, trip, updatedAt }`. |
| `POST /api/trips/draft` | Creates the itinerary and Travelbot brief together from a validated `{ plan, turns }`. |
| `GET /api/trips/:id` | `200` with the stored trip and optional `thread`, or `404`. |
| `PUT /api/trips/:id` | Replaces the document. Autosave sends the last `updatedAt` as `X-Trip-Version`. A missing header returns `428`. A stale header returns `409`. |
| `DELETE /api/trips/:id` | Send `X-Trip-Version` with no body. Deletes the matching version and its chats, then closes live sessions with code `4404`. Returns `204`, `409` for a stale version, or `404` if already gone. |
| `POST /api/trips/:id/review` | Saves `{ expected, thread }` without changing the itinerary. |
| `PUT /api/trips/:id/review` | Saves `{ expected, thread, trip }` in a single database update on a planning checkpoint, approval or undo. |
| `GET /healthz`, `GET /readyz` | Liveness, and readiness including a database check. |

Use the last saved `updatedAt` as `expected`. If someone else has saved in the meantime, a versioned write returns `409` and changes nothing. Read the latest trip before retrying. The web app keeps up to 40 recent exchanges and drops the oldest to fit a 158 kB budget. The API enforces a 160 kB thread limit.

Invalid input is answered with `422` and an `issues` list, each naming the faulty field, for example `days[0].activities[1].name`. Nothing is stored.

## Importing from an agent

**Open itinerary** takes pasted JSON. **Copy prompt**, beside the input, puts instructions on the clipboard that an external agent can follow. The shape:

```json
{"title":"Lisbon","days":[{"date":"2027-05-15","activities":[
  {"name":"Lunch","time":"13:00","address":"Market Hall","notes":"Meet outside"}
]},{"date":"2027-05-16","activities":[]}]}
```

- `title`, each day's `date` (YYYY-MM-DD) and `activities` list, and each activity's `name` are required.
- `time` (24-hour HH:MM), `address` and `notes` are optional.
- `travel` on each stop after the first describes the journey from the previous stop that day. For example, `{"mode":"walk","minutes":15,"km":1.1,"source":"estimate"}`. Modes are `walk`, `drive`, `bike`, `transit`, `train`, `ferry` and `flight`. Only mode is required. Source can be `estimate`, `manual` or `route`.
- Days and activities keep the order they are written in.
- Fields the schema does not know are rejected by name, not dropped, so nothing an agent wrote is lost without notice.
- A Markdown code fence around the JSON is accepted.

Invalid input stays in the field. Text that is not JSON gets a line and column, with the cursor placed on the fault. A document with faulty fields gets one line per field, each with its path. Nothing is saved until the whole document is valid.

## Optional planning services

Timing checks run locally. **Run AI review** sends dates, stop names, addresses, times and travel details to Azure OpenAI. Travelbot adds stay names and addresses, overnight travel modes, your message, recent conversation, review context and the selected stop, if any. Card notes, title, photos and the trip ID are excluded from the itinerary sent to the model. Anything you type into chat goes to the model and can be read by anyone with the trip link. **Estimate with AI** sends only two places and a travel mode.

Travelbot sends a booking attachment to Azure OpenAI only for that request with `store: false`. The browser renders a selected PDF page or image as a JPEG. The PDF stays on the device. The app keeps attachments out of PostgreSQL, the next request and the shared history. The model can only propose an addition or update for an attachment. The editor displays a validated proposal or a predefined clarification. Captions and proposed card details are shared with the trip.

For saved-trip chat, the server estimates tokens with o200k_base. It targets 16,000 tokens for the board, question, history and memory, reserving at least 2,048 for memory. The newest complete exchanges fit within the remaining history allowance of 6,000 tokens and 15 pairs. The brief, review and pending proposal have priority. These are packing targets. Instructions, tool definitions, lookups and attachments are separate.

On overflow, an ordinary chat request can spend up to six seconds on one summary call before the tool loop. Both share the 40-second request deadline. It keeps roughly two thirds of the pairs that fit and considers older traveler messages for memory. It excludes flagged booking turns, undone edits and likely identifiers. A validated summary holds up to six source sentences per category, each at most 140 characters. The summary and its position in the thread save with the completed reply under the same version check. On failure the chat continues with the old summary and the recent pairs that fit. A later request can retry while those messages remain in the 40-exchange, 158 kB thread. Repeated failures or very long chats can cause facts to be missed.

Travelbot streams progress and replies as newline-delimited JSON. The regular chat tool loop can make up to four sequential model calls with up to 2,048 output tokens each and a 37-second deadline. Each lookup returns its result to the model before it chooses the next step. The final step answers or proposes one edit for approval. Booking attachments stay on a single restricted call. No tool writes to the database. The editor checks the proposed change against the current trip and builds the preview from the same fields that approval applies.

The editor advertises citation support with `X-Travelbot-Web: 1`. Common hours, admission and entry questions force a first lookup. Plain edit commands use itinerary tools and Maps. The model chooses when to search for other travel questions. The chat request includes Azure’s native `web_search` tool. A simple web answer uses one Responses API request, including up to two hosted actions such as a search and a page open. The editor shows progress on the first search event and waits for citation validation before displaying the answer. An app tool such as Maps may need a follow-up model request. Trip memory compaction can still run separately. The service requires a completed web search and checks the provider’s citation links. Up to five HTTPS sources save with the shared answer and stay out of follow-up prompts. A citation does not guarantee that the answer is correct.

[Azure web search](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/web-search) can incur additional charges and search terms can leave the Azure compliance boundary. Use a deployment that supports the hosted tool. Azure chooses the search terms inside the model request, so the app cannot inspect those terms before the search. The server withholds the tool for attachments, offline requests and signs of sensitive data in the message or trip context. The filter cannot recognize every private detail. Avoid including sensitive information. The request log shows a nested web lookup from the first search event through citation validation and records the source count. The inspector shows hosted actions and the cleaned reply, omitting search queries and raw page content.

**Calculate route** asks Azure Maps for a walking or driving preview. Travelbot can check a forecast, locate a new place and compare a direct trip with a detour through a saved or proposed stop. Both routes use the same endpoints and travel mode and exclude time spent visiting. Raw tool responses and progress labels stay transient. The shared conversation keeps the answer or proposal. A verified pin can accompany an addition or replacement. The editor applies it only on approval. Generated days can save route summaries alongside their stops.

Trip checks and Travelbot choose the [Azure Maps forecast window](https://learn.microsoft.com/en-us/rest/api/maps/weather/get-daily-forecast) that covers the requested dates, up to 45 days. The server prefers a pinned stop per day, reuses lookups for the same location and matches each result by its local date. For an ambiguous street address, a separate lookup can confirm the city for weather. The city label appears in the forecast and the coordinates never replace a stop pin. The app shows available days even if others are outside the forecast window. It distinguishes dates outside coverage from missing locations and service failures.

Configure these server-only variables on Fastify. For local development use `apps/api/.env`.

| Variable | Value |
| --- | --- |
| `AZURE_OPENAI_ENDPOINT` | Azure OpenAI resource URL without a path |
| `AZURE_OPENAI_DEPLOYMENT` | Model deployment name. The hosted app uses `trip-review` with GPT-6.2 Sol and structured Responses output. |
| `AZURE_OPENAI_API_KEY` | Azure OpenAI key, supplied as a Container Apps secret reference |
| `AZURE_MAPS_KEY` | Azure Maps key, supplied as a Container Apps secret reference |

The endpoint `POST /api/plan` accepts only validated brief, draft, review, chat or estimate requests up to 28,000 bytes. A chat request may also include one attachment of up to 12,000 booking text characters or 1,000,000 characters for an inline JPEG data URL. Reviews and chat handle up to 100 stops and 31 days. Each process limits planner calls to 8 per client per minute, 24 overall per minute and 120 per hour. Counts reset on restart. Replicas do not share these counters. Configure a shared gateway quota for a larger public launch. The automated browser tests mock planner requests. They need no Azure credentials.
