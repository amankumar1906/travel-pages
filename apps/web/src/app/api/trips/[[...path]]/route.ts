/**
 * Forwards `/api/trips` requests to the API service.
 *
 * The browser only ever talks to this app's own origin, so the API needs no
 * CORS setup and does not have to be reachable from the internet. `API_URL`
 * is read on every request, which lets one build run against any API.
 */
import { MAX_BODY_BYTES } from "@itinerary/schema";

const DEFAULT_API_URL = "http://127.0.0.1:4000";
const TIMEOUT_MS = 15_000;

const NO_STORE = { "Cache-Control": "no-store" };

function unavailable(): Response {
  return Response.json(
    {
      error: "api_unreachable",
      message: "The itinerary service is not reachable right now.",
    },
    { status: 502, headers: NO_STORE },
  );
}

async function forward(request: Request, ctx: RouteContext<"/api/trips/[[...path]]">) {
  const { path = [] } = await ctx.params;
  const base = (process.env.API_URL ?? DEFAULT_API_URL).replace(/\/+$/, "");
  const target = [base, "api", "trips", ...path.map(encodeURIComponent)].join("/");

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const maxBytes = path[1] === "review" ? MAX_BODY_BYTES + 170_000 : MAX_BODY_BYTES;
  if (hasBody && Number(request.headers.get("content-length") ?? 0) > maxBytes) {
    return Response.json(
      {
        error: "too_large",
        message: `The itinerary is larger than ${maxBytes / 1000} kB.`,
      },
      { status: 413, headers: NO_STORE },
    );
  }

  const headers = new Headers({ Accept: "application/json" });
  const version = request.headers.get("x-trip-version");
  if (version) headers.set("X-Trip-Version", version);
  if (request.headers.get("x-trip-pins") === "1") headers.set("X-Trip-Pins", "1");
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("Content-Type", contentType);
  // One id follows the request through both services' logs.
  headers.set("X-Request-Id", request.headers.get("x-request-id") ?? crypto.randomUUID());

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return unavailable();
  }

  const responseHeaders = new Headers(NO_STORE);
  for (const name of ["content-type", "location", "x-request-id"]) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }
  return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
}

export { forward as GET, forward as POST, forward as PUT };
