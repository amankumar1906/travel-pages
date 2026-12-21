import { opsDetailsSchema, opsEventSchema, type OpsDetails, type OpsEvent } from "@itinerary/schema";

// One fixed private origin. Never forward user headers, cookies or URLs.
export async function opsRequest(path: "/runs" | "/events" | "/details" | `/details/${string}` | `?hours=${1 | 24 | 168}`, body?: unknown) {
  const key = process.env.OPS_TOKEN;
  if (!key) throw new Error("Telemetry is disabled");
  const base = (process.env.API_URL ?? "http://127.0.0.1:4000").replace(/\/+$/, "");
  return fetch(base + "/internal/ops" + path, {
    method: body ? "POST" : "GET",
    redirect: "error", cache: "no-store", signal: AbortSignal.timeout(path === "/events" ? 2000 : 6000),
    headers: { Authorization: "Bearer " + key, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

export async function recordOps(event: OpsEvent) {
  if (!process.env.OPS_TOKEN) return;
  try {
    const safe = opsEventSchema.parse(event);
    if ((await opsRequest("/events", safe)).ok) return;
  } catch { /* Keep telemetry failures out of the request path and raw errors out of logs. */ }
  console.warn("Could not persist a Travel Pages operations event");
}

export async function recordDetails(details: OpsDetails) {
  if (!process.env.OPS_TOKEN) return;
  try {
    const safe = opsDetailsSchema.parse(details);
    if ((await opsRequest("/details", safe)).ok) return;
  } catch { /* An optional debugging sample must never affect the planner. */ }
  console.warn("Could not persist model call details");
}
