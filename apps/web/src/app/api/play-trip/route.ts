import { LIMITS, overnightSchema, TRAVEL_MODES } from "@itinerary/schema";
import { z } from "zod";
import { playTrip } from "@/lib/play-trip-service";

const stop = z.strictObject({
  name: z.string().trim().min(1).max(LIMITS.name),
  address: z.string().trim().max(LIMITS.address).optional(),
  mode: z.enum(TRAVEL_MODES).optional(),
});
const itinerary = z.strictObject({
  days: z.array(z.strictObject({
    stops: z.array(stop).max(60), overnight: overnightSchema.optional(),
  })).min(1).max(31),
});
const maxBytes = 100_000;
const headers = { "Cache-Control": "no-store" };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });
const limits = "Play trip supports up to 60 stops across 31 days.";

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
  if (!request.body || Number(request.headers.get("content-length")) > maxBytes) return null;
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
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return JSON.parse(text + decoder.decode());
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
  const data = itinerary.safeParse(await readBody(request).catch(() => null));
  if (!data.success) return fail("Check your itinerary. " + limits, 400);
  const count = data.data.days.reduce((sum, d) => sum + d.stops.length, 0);
  if (count > 60) return fail(limits, 400);
  const nights = data.data.days.filter(day => day.overnight).length;
  if (!admit(request, count + nights)) return fail("Playback limit reached. Please try again later.", 429);
  try {
    const result = await playTrip(data.data, request.signal);
    return Response.json(result, { headers });
  } catch {
    return fail("Couldn’t map this trip. Please try again.", 502);
  }
}
