import { LIMITS } from "@itinerary/schema";
import { z } from "zod";
import { searchPlaces } from "@/lib/place-search";

const input = z.strictObject({
  query: z.string().trim().min(2).max(LIMITS.address).regex(/[\p{L}\p{N}]/u),
  context: z.string().trim().max(LIMITS.address).optional(),
  near: z.strictObject({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180) }).optional(),
});
const headers = { "Cache-Control": "no-store" };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });

// An anonymous search can cost two Maps lookups. Cap the whole process
// even if a caller varies the IP header, as well as limiting each client.
const clients = new Map<string, number>();
let minute = -1, total = 0, hourly = 0;
function admit(request: Request) {
  const now = Math.floor(Date.now() / 60_000);
  if (minute !== now) {
    if (Math.floor(now / 60) !== Math.floor(minute / 60)) hourly = 0;
    minute = now;
    total = 0;
    clients.clear();
  }
  const client = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";
  const count = clients.get(client) ?? 0;
  if (count >= 60 || total >= 180 || hourly >= 2_000) return false;
  clients.set(client, count + 1);
  total++;
  hourly++;
  return true;
}

const maxBytes = 4096;
async function readBody(request: Request) {
  if (Number(request.headers.get("content-length")) > maxBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = new Uint8Array(maxBytes);
  let used = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (used + value.length > bytes.length) {
      await reader.cancel();
      return null;
    }
    bytes.set(value, used);
    used += value.length;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, used)));
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
    (origin && URL.parse(origin)?.host !== (request.headers.get("host") ?? new URL(request.url).host))) {
    return fail("Open Travel Pages to search for a place.", 403);
  }
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") {
    return fail("Send JSON.", 415);
  }
  const data = input.safeParse(await readBody(request).catch(() => null));
  if (!data.success) return fail("Enter a place or address.", 400);
  if (!admit(request)) return fail("Too many searches. Try again in a minute.", 429);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(4_000)]);
  const result = await searchPlaces(data.data, signal);
  return result ? Response.json(result, { headers }) : fail("Place search is unavailable. You can still drop a pin.", 503);
}
