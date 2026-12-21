import { traceOutput, traceRequest } from "../ops/ops-trace.ts";
import { LIMITS, overnightSchema, pinSchema, TRAVEL_MODES } from "@itinerary/schema";
import { z } from "zod";
import { playTrip } from "../maps/play-trip-service.ts";
import { countStops, maxPinBytes, pinBytes, TOOL_LIMITS, tripCapacity } from "@itinerary/shared/trip-tool-limits";

const stop = z.strictObject({
  name: z.string().trim().min(1).max(LIMITS.name),
  address: z.string().trim().max(LIMITS.address).optional(),
  pin: pinSchema.optional(),
  mode: z.enum(TRAVEL_MODES).optional(),
});
const itinerary = z.strictObject({
  days: z.array(z.strictObject({
    stops: z.array(stop).max(TOOL_LIMITS.stops), overnight: overnightSchema.optional(),
  })).min(1).max(TOOL_LIMITS.days),
});
export const maxBytes = TOOL_LIMITS.mapBytes + maxPinBytes;
const headers = { "Cache-Control": "no-store" };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });
const limits = "Play trip supports " + tripCapacity + ".";
const tooLarge = Symbol();

// Anonymous endpoint. Budget by stop count, across all clients as well as per IP.
// One stop can cost two geocodes, one POI search and one road lookup.
let minute = -1;
let total = 0;
let hourly = 0;
const clients = new Map<string, number>();
function admit(request: Request, stops: number) {
  const now = Math.floor(Date.now() / 60_000);
  if (now !== minute) {
    if (Math.floor(now / 60) !== Math.floor(minute / 60)) hourly = 0;
    minute = now;
    total = 0;
    clients.clear();
  }
  const ip = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";
  const cost = Math.max(10, stops);
  const count = (clients.get(ip) ?? 0) + cost;
  if (count > 180 || total + cost > 480 || hourly + cost > 3000) return false;
  clients.set(ip, count);
  total += cost;
  hourly += cost;
  return true;
}

async function readBody(request: Request) {
  if (!request.body) return null;
  const declared = Number(request.headers.get("content-length"));
  if (declared > maxBytes) return tooLarge;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    if (bytes > maxBytes) {
      await reader.cancel();
      return tooLarge;
    }
    text += decoder.decode(value, { stream: true });
  }
  return { value: JSON.parse(text + decoder.decode()), bytes: Math.max(bytes, declared || 0) };
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
    (origin && URL.parse(origin)?.host !== request.headers.get("host"))) {
    return fail("Open Travel Pages to play your trip.", 403);
  }
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return fail("Send JSON.", 415);
  }
  const body = await readBody(request).catch(() => null);
  const oversized = "The map request is too large. Shorten long place names or addresses.";
  if (body === tooLarge) return fail(oversized, 400);
  const data = itinerary.safeParse(body?.value);
  if (!data.success) return fail("Check your itinerary. " + limits, 400);
  const count = countStops(data.data.days);
  if (count > TOOL_LIMITS.stops) return fail(limits, 400);
  if (body && body.bytes > TOOL_LIMITS.mapBytes + pinBytes(data.data.days)) return fail(oversized, 400);
  const nights = data.data.days.filter(day => day.overnight).length;
  return traceRequest(request, "play", data.data, async () => {
    if (!admit(request, count + nights)) return fail("Playback limit reached. Please try again later.", 429);
    try {
      const result = await playTrip(data.data, request.signal);
      return Response.json(traceOutput(result), { headers });
    } catch {
      return fail("Couldn’t map this trip. Please try again.", 502);
    }
  });
}
