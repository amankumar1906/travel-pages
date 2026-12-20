/** Browser-side calls to the trips API. */
import type { StoredTrip, Trip, TripIssue, Thread, Plan } from "@itinerary/schema";

export class ApiError extends Error {
  /** HTTP status, or 0 when the server could not be reached at all. */
  readonly status: number;
  readonly issues: TripIssue[];

  constructor(message: string, status: number, issues: TripIssue[] = []) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.issues = issues;
  }

  /** True when the same request may succeed later without any change. */
  get retryable(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

async function fetchTrip(path: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: {
        Accept: "application/json",
        ...(init.body && { "Content-Type": "application/json" }),
        ...(init.method === "PUT" && { "X-Trip-Pins": "1" }),
        ...init.headers,
      },
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiError("Could not reach the server.", 0);
  }

  if (response.ok) return response;

  let body: { message?: string; issues?: TripIssue[] } = {};
  try {
    body = await response.json();
  } catch {
    // Not a JSON error body, e.g. a proxy's HTML error page.
  }
  throw new ApiError(
    body.message ?? `The server answered with an error (${response.status}).`,
    response.status,
    body.issues ?? [],
  );
}

async function request(path: string, init: RequestInit = {}): Promise<StoredTrip> {
  const response = await fetchTrip(path, init);
  return response.json();
}

// A trip that was just created is handed to the editor without a second
// round trip. Each entry is used once, so a reload always asks the server.
const justCreated = new Map<string, StoredTrip>();

export async function createTrip(trip: Trip): Promise<StoredTrip> {
  const stored = await request("/api/trips", {
    method: "POST",
    body: JSON.stringify(trip),
  });
  justCreated.set(stored.id, stored);
  return stored;
}

export async function createDraft(input: { plan: Plan; turns: { question: string; answer: string }[] }) {
  const stored = await request("/api/trips/draft", { method: "POST", signal: AbortSignal.timeout(18_000), body: JSON.stringify(input) });
  justCreated.set(stored.id, stored);
  return stored;
}

export async function loadTrip(id: string, signal?: AbortSignal): Promise<StoredTrip> {
  const fresh = justCreated.get(id);
  if (fresh) {
    justCreated.delete(id);
    return fresh;
  }
  return request(`/api/trips/${encodeURIComponent(id)}`, { signal });
}

/** A stale deletion requires another explicit confirmation. Never retry it. */
export async function deleteTrip(id: string, version: string) {
  const response = await fetchTrip("/api/trips/" + encodeURIComponent(id), {
    method: "DELETE",
    headers: { "X-Trip-Version": version },
    signal: AbortSignal.timeout(18_000),
  });
  if (response.status !== 204) throw new ApiError("Couldn’t confirm deletion.", response.status);
  justCreated.delete(id);
}

export async function saveTrip(
  id: string,
  trip: Trip,
  options: { keepalive?: boolean; version: string },
): Promise<StoredTrip> {
  const body = JSON.stringify(trip);
  // `keepalive` lets a save finish while the tab closes, but browsers cap
  // those bodies at 64 kB, so larger documents go out as normal requests.
  const keepalive = Boolean(options.keepalive) && new Blob([body]).size < 60_000;
  return request(`/api/trips/${encodeURIComponent(id)}`, {
    method: "PUT",
    body,
    keepalive,
    headers: { "X-Trip-Version": options.version },
  });
}

export async function saveReview(id: string, expected: string, thread: Thread, trip?: Trip): Promise<StoredTrip> {
  const saved = await request("/api/trips/" + encodeURIComponent(id) + "/review", {
    method: trip ? "PUT" : "POST",
    signal: AbortSignal.timeout(18_000),
    body: JSON.stringify({ expected, thread, trip }),
  });
  if (justCreated.has(id)) justCreated.set(id, saved);
  return saved;
}
