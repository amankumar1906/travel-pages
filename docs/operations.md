# Operations and evaluations

[Travel Pages](../README.md)

Open `/ops` directly and sign in with the viewer key. The trip and landing page have no link to it. The dashboard takes a snapshot on open, on a time-window change and when you press **Refresh**. The access cookie lasts eight hours and only applies to the operations API. Sign out after screen sharing.

Set `OPS_TOKEN` on Fastify and the evaluation CLI. Configure a separate `OPS_VIEW_KEY` on Fastify for dashboard access. Use secrets of at least 24 characters, for example the output of `openssl rand -hex 24`. Keep both outside the repo and the keys out of URLs. Azure Container Apps can supply both through secret references. Without a service token the planner skips tracing. Without a viewer key the dashboard stays locked.

## Dashboard

- **Overview** counts validated planner, playback and search requests, including unsuccessful responses. The 95th percentile uses the nearest rank among completed requests. Pin coverage and measured routes use returned draft days. A draft request can produce one to three days.
- **Request log** expands a trace by its random ID, also returned in `x-trace-id`. Times include reading the provider response. Overlapping steps share elapsed time. Each trace includes at most 64 steps, plus totals. A stream ending with an error still counts as a failure if HTTP returned 200. Rejected requests above the local rate limit are sampled up to 12 per Fastify replica per minute. Invalid input rejected before tracking and traffic outside these endpoints are excluded.
- **Evaluations** shows checks on actual responses separately from thirteen operator-run scenarios. The nearby alternative case checks whether Travelbot suggests a specific place after two unhelpful replies about Tongva Park. The web case checks for the [Getty Center closure](https://www.getty.edu/news/getty-announces-major-modernization-efforts/) on April 6, 2027, an official citation, exactly one Azure model request and no itinerary edit. The hotel case verifies three nights in one proposal and the correct Mumbai branch. Four test trip memory. They check recall after 30 exchanges, a corrected breakfast time, a rejected park and the current schedule overriding an old meeting time. Standard traces show counts for recent history, estimated tokens, turns summarized and whether the model received any saved facts.

When a web answer looks wrong, expand the request and check the web search outcome. A completed search can still fail the citation check. The log distinguishes missing citations, a skipped or failed search, an empty answer, a model that returned only `UNVERIFIED`, and an invalid response. When a completed search requests a Maps lookup before answering, the log shows that step separately. There is no web claim to grade at that point. Older traces show only the combined check.

## Inspect a model call

For a quick example, open **Evaluations → Recall a dietary preference → Model calls** on a recent run. Select **Call 1** to see how Travelbot summarized the older messages and **Call 2** to see what reached the answer model. The detour case shows a tool request followed by the evidence returned to the next call.

With operations enabled, the server captures eligible model calls automatically, including the first request from a signed-out browser. Ask Travelbot a question, then sign in to `/ops` and open **Request log**. If it’s already open, select **Refresh**. Expand the **Captured** row and choose a numbered **Azure AI** step. Call numbers pair requests and responses even if two calls finish out of order. Azure supplies usage counts when available. The history estimate covers recent messages only.

Capture has no timer. To opt out in this browser, use **Turn off logging in this browser** in Travelbot or switch off **Capture my calls** in Operations. The browser stores only the opt-out in an HttpOnly cookie. Signing in or out leaves that choice alone. Clearing cookies or using a new browser restores the default. The preference controls new requests from that browser. Other people on a shared trip have their own settings.

Anyone with operations access can read the redacted excerpts for 24 hours. Details may contain itinerary information, including prior messages from other travelers and place names. Redaction cannot reliably identify every personal detail. Keep real trips and private information out of demos. Booking requests, including ticket images, are excluded. Captures omit credentials, provider error bodies and private reasoning. Large excerpts are shortened.

New operator-run evaluation cases also save excerpts for 24 hours, apart from bookings. Details are stored separately in `ops_details` and retrieved on demand with a viewer session. Expired details are inaccessible and the next telemetry write removes them. Older rows have no captured text. A malformed or missing journey can fail a check on a completed request. The checks cover specific properties and cannot tell whether a traveler enjoyed the plan.

## Evaluate a release

To evaluate a release, run the following from the matching checkout with the service token supplied through the environment. Use only the trusted Travel Pages deployment as the target. This makes thirteen billable planner requests using fictional data. Requests can use Azure OpenAI, Maps and web search. The live CLI spaces case starts at least eight seconds apart. Authenticated synthetic requests have a separate allowance of one full suite per minute per Fastify replica and share the 120-per-hour ceiling. They bypass customer telemetry and never create or edit a trip.

```sh
node --test tools/eval-travelbot.test.mjs
node tools/eval-travelbot.mjs https://YOUR-TRAVEL-PAGES-HOST
```

The runner records the commit, case names, verdicts, elapsed times and available trace IDs. A mismatch or unavailable result exits nonzero after the summary uploads. Inspect failures before retrying. **Evaluations** compares the selected run to the previous run. You can pass an explicit deployed Git short SHA after the host if your checkout differs.

## Request log retention

After a response finishes, Fastify writes a validated event directly to PostgreSQL. Losing a telemetry write leaves the trip usable. The snapshot table `ops_samples` excludes prompts, answers, filenames, attachments, place names, pins, user IDs and trip IDs. PostgreSQL returns the latest 500 events within the selected window and up to 12 evaluation runs. Snapshot records age out after 14 days and are deleted on the next write.
