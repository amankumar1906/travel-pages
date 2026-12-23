# Architecture and API

[Travel Pages](../README.md)

One Fastify process serves the browser, API and WebSocket connections on port 3000. A trip link loads the React application. The browser requests the saved document at `/api/trips/:id` and joins `/live/:id` on the same host. Only Fastify talks to PostgreSQL, Azure OpenAI and Azure Maps.

| Directory | Responsibilities |
| --- | --- |
| [apps/api/src](../apps/api/src) | Start in [server.ts](../apps/api/src/server.ts). [app.ts](../apps/api/src/app.ts) handles trips and health checks, [live.ts](../apps/api/src/live.ts) handles collaboration, and [site.ts](../apps/api/src/site.ts) serves the built UI. |
| [apps/api/src/routes](../apps/api/src/routes) | HTTP handlers for planning, location search, playback and map tiles. |
| [apps/api/src/planning](../apps/api/src/planning) | Travelbot, trip memory, generation, verification, repairs and reviews. |
| [apps/api/src/maps](../apps/api/src/maps) | Geocoding, forecasts, walking and driving times, route geometry and map verification. |
| [apps/api/src/ops](../apps/api/src/ops) | Dashboard authorization, traces, evaluation checks and storage. |
| [apps/web/src](../apps/web/src) | React screens, styles, browser interactions and HTTP clients. Vite builds static files into `apps/web/dist`. |
| [packages/schema](../packages/schema) | Shared Zod validation for saved trips, planning, conversations and telemetry. |
| [packages/shared](../packages/shared) | Browser-safe request and response types, editing rules and change previews. |
| [packages/kyoto](../packages/kyoto) | Walking network, place index and attribution for the example trip. |

## Live collaboration

1. The browser opens a same-origin WebSocket at `/live/:id` directly to Fastify. The server checks the origin and trip, subscribes before reading the snapshot and sends the current revision and chat history. Each API instance shares one dedicated PostgreSQL `LISTEN` connection across rooms.
2. A save compares its starting revision with the current row. After the transaction commits, a PostgreSQL trigger publishes the trip ID and revision. Every API instance forwards the event only to that trip's sockets. The live subscription fetches a fresh snapshot only when behind. A reconnect retries a missed refresh even when the server revision is unchanged. Position markers from an older revision are hidden to avoid identifying the wrong stop after a move. An open edit, drag or unsaved change defers the refresh.
3. If Alice moves lunch while Ben adds a museum, a stale write returns HTTP 409. The browser compares the starting trip, local edits and latest saved trip. It merges independent changes and retries against the new version. If both change lunch to different times, it asks which value to keep. Imported stops have no permanent IDs, so duplicate names or competing moves can also require a choice. An edit on another day keeps a pending Travelbot proposal available for approval. A change to a day the proposal relies on invalidates it. PostgreSQL compares the affected days inside the same versioned update.
4. Presence is transient. Switching tabs clears the cursor but keeps the editing badge while a stop dialog is open. Closing the dialog or disconnecting clears the badge. Pointer positions are fractions of a card or board, so they work across screen sizes. The browser and API combine rapid pointer movements before broadcasting via PostgreSQL notifications. Group chat uses its own table. Under a per-trip row lock, one transaction inserts a message, keeps the latest 50 and publishes the message. Group messages never enter Travelbot context or change the trip revision. The composer clears a message only when its saved echo returns. If confirmation is lost, the draft stays available. Check the chat before retrying because delivery may already have succeeded.
5. No timer fetches trip, chat or AI state. The server sends a WebSocket ping every 25 seconds to detect dead connections. Each API instance with active rooms also publishes one heartbeat on the notification channel per interval, regardless of visitor count. Other instances remove its remaining visitors after two missed heartbeats, typically 50–75 seconds after a crash. A dropped socket reconnects with exponential backoff and jitter. The new welcome catches up on missed commits. Losing the database listener disconnects local clients so they resynchronize. Autosave waits 800 ms after an edit and retries transient failures at most four times. Unsaved edits live in the tab, so wait for **Saved** before leaving.

The current design targets small groups. Each API instance caps sockets at 256 overall and 32 per itinerary. At larger scale, measure database notification traffic from pointers and move transient presence to a separate broker if it starts competing with saves. Keep version checking in PostgreSQL.

## Generating an itinerary

The server validates the outline and creates the dated board and conversation together. The initiating tab requests up to three days per Azure response. Each day starts location and route checks as soon as its stops arrive, so checks and repairs can overlap across the batch. The server releases completed days in order. The browser saves each day, its explanation and the next day number atomically. The next request includes prior stops to reduce repetition. Generated trips cover 1–14 days and up to four stops per day.

Before saving each day, the server looks up the places, checks walking or driving times where possible, and allows time for each visit. Fixed times stay put. A flexible stop can move up to 90 minutes. The server can swap two adjacent optional visits when a measured alternative saves at least 20 minutes and 20% of that day's travel time. It can also request one targeted correction for a missing address or a schedule conflict, then check the result again. Travelbot checks an address correction first, then a nearby alternative for optional visits. If one optional location still cannot be matched, it can leave that time open when at least two mapped visits remain and any new connection can be verified. The day explanation records the change.

When a pin is missing, the server can keep the place and its original address. A journey without a measured time keeps a labeled estimate if one is available. Otherwise the time stays blank for the traveler to fill in. Trip checks flags missing details. A free day has an explicit marker in the saved progress so it survives a reload. It cannot replace a day with a confirmed booking.

The outline and each batch of up to three days each have one recovery attempt within the original request deadline. A malformed day triggers a request for just that date. If the stream breaks, the server asks for the unfinished dates after the last completed day. A temporary service error can use the same retry. A missing booking that still cannot be restored pauses generation. Cancellation and provider refusals stop immediately.

Two simultaneous resumes may both start generating days, but only a save against the current version can commit. The server logs counts, travel-time totals, changed slot indexes and repair outcomes without names, addresses, times of day or coordinates.

## Travelbot

Timing checks run locally. **Run AI review** sends dates, stop names, addresses, times and travel details to Azure OpenAI. Travelbot adds stay names and addresses, overnight travel modes, your message, recent conversation, review context and the selected stop, if any. Card notes, title, photos and the trip ID are excluded from the itinerary sent to the model. Anything you type into chat goes to the model and can be read by anyone with the trip link. **Estimate with AI** sends only two places and a travel mode.

Travelbot sends a booking attachment to Azure OpenAI only for that request with `store: false`. The browser renders a selected PDF page or image as a JPEG. The PDF stays on the device. The app keeps attachments out of PostgreSQL, the next request and the shared history. The model can only propose an addition or update for an attachment. The editor displays a validated proposal or a predefined clarification. Captions and proposed card details are shared with the trip.

### Conversation memory

For saved-trip chat, the server estimates tokens with o200k_base. It targets 16,000 tokens for the board, question, history and memory, reserving at least 2,048 for memory. The newest complete exchanges fit within the remaining history allowance of 6,000 tokens and 15 pairs. The brief, review and pending proposal have priority. These are packing targets. Instructions, tool definitions, lookups and attachments are separate.

On overflow, an ordinary chat request can spend up to six seconds on one summary call before the tool loop. Both share the 40-second request deadline. It keeps roughly two thirds of the pairs that fit and considers older traveler messages for memory. It excludes flagged booking turns, undone edits and likely identifiers. A validated summary holds up to six source sentences per category, each at most 140 characters. The summary and its position in the thread save with the completed reply under the same version check. On failure the chat continues with the old summary and the recent pairs that fit. A later request can retry while those messages remain in the 40-exchange, 158 kB thread. Repeated failures or very long chats can cause facts to be missed.

### Tools and web search

Travelbot streams progress and replies as newline-delimited JSON. The regular chat tool loop can make up to four sequential model calls with up to 2,048 output tokens each and a 37-second deadline. Each lookup returns its result to the model before it chooses the next step. The final step answers or proposes one edit for approval. Booking attachments stay on a single restricted call. No tool writes to the database. The editor checks the proposed change against the current trip and builds the preview from the same fields that approval applies.

For a direct forecast question Travelbot uses Azure Maps for the selected trip date. If no matching forecast is available, it explains the gap. Weather results appear with an Azure Maps and AccuWeather attribution.

The editor advertises citation support with `X-Travelbot-Web: 1`. Questions about hours, possible closures, admission and entry can force a first lookup. Plain edit commands use itinerary tools and Maps. The model chooses when to search for other travel questions. The chat request includes Azure’s native `web_search` tool. A simple web answer uses one Responses API request, including up to two hosted actions such as a search and a page open. The editor shows progress on the first search event and waits for citation validation before displaying the answer. An app tool such as Maps may need a follow-up model request. Trip memory compaction can still run separately. The service requires a completed web search and checks the provider’s citation links. After a completed search, Travelbot keeps the final answer even if some citations are missing. It flags uncertainty, withholds any proposed change and records the citation failure. It saves up to five validated HTTPS sources with the shared answer and leaves those links out of follow-up prompts. A citation does not guarantee that the answer is correct.

If an optional search fails to deliver a useful answer, Travelbot can retry within its four steps using the original request and trip. It discards the search output. Only an explicit, unconditional replacement request can produce a swap on this recovery path. A traveler-specified place can be previewed with a map warning. A model-selected replacement needs a matched pin. Every change still needs approval.

[Azure web search](https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/web-search) can incur additional charges and search terms can leave the Azure compliance boundary. Use a deployment that supports the hosted tool. Azure chooses the search terms inside the model request, so the app cannot inspect those terms before the search. The server withholds the tool for attachments, offline requests and signs of sensitive data in the message or trip context. The filter cannot recognize every private detail. Avoid including sensitive information. The request log shows a nested web lookup from the first search event through citation validation and records the source count. The inspector shows hosted actions and the cleaned reply, omitting search queries and raw page content.

## Maps and forecasts

The shared trip can store a `pin` with numeric `lat` and `lon` and a `source` of `search`, `manual` or `auto`. Map tools use saved points before looking up an address. The server keeps these coordinates out of model prompts. Search uses `POST /api/places` with the search text and optional nearby stop context. Older tabs must refresh before saving changes that could remove pins.

**Calculate route** asks Azure Maps for a walking or driving preview. Travelbot can check a forecast, locate a new place and compare a direct trip with a detour through a saved or proposed stop. Both routes use the same endpoints and travel mode and exclude time spent visiting. Raw tool responses and progress labels stay transient. The shared conversation keeps the answer or proposal. A verified pin can accompany an addition or replacement. The editor applies it only on approval. Generated days can save route summaries alongside their stops.

Trip checks and Travelbot choose the [Azure Maps forecast window](https://learn.microsoft.com/en-us/rest/api/maps/weather/get-daily-forecast) that covers the requested dates, up to 45 days. The server prefers a pinned stop per day, reuses lookups for the same location and matches each result by its local date. For an ambiguous street address, a separate lookup can confirm the city for weather. The city label appears in the forecast and the coordinates never replace a stop pin. The app shows available days even if others are outside the forecast window. It distinguishes dates outside coverage from missing locations and service failures.

### Playback

The browser loads MapLibre on demand and sends one request to `POST /api/play-trip` with stop and accommodation names, addresses, pins and travel modes. Notes, trip ID, photos and conversations stay out of the request. Preview up to 100 activities and 31 days per trip. Overnight stays do not count against the activity limit.

- Fastify handles Azure Maps geocoding, route geometry, map tiles and attribution using `AZURE_MAPS_KEY`. In central Kyoto a local pedestrian graph fills gaps in Azure coverage. It uses A* to find a short path along mapped streets and trails. [Data, license and limitations](../packages/kyoto/kyoto.txt) · [Rebuild the graph](../tools/build-kyoto.py). This preview cannot verify opening hours, restrictions or closures.
- An elapsed-time timeline drives the camera and draws the route on a canvas using the current map projection. The marker follows cumulative distance so extra points on a bend do not change its speed. Pausing, changing days and restarting the tour reuse the same in-memory path. No timer fetches itinerary data.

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

The endpoint `POST /api/plan` accepts only validated brief, draft, review, chat or estimate requests up to 28,000 bytes. A chat request may also include one attachment of up to 12,000 booking text characters or 1,000,000 characters for an inline JPEG data URL. Reviews and chat handle up to 100 stops and 31 days. Each process limits planner calls to 8 per client per minute, 24 overall per minute and 120 per hour. Counts reset on restart. Replicas do not share these counters. Configure a shared gateway quota for a larger public launch.

See the [JSON import example](guide.md#importing-from-an-agent) and [server configuration](development.md#configuration).
