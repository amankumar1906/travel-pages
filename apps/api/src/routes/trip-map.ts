import { env } from "node:process";

// Expose only the map tiles used by the player and their required credits.
// Never forward request headers, query parameters or a user-selected host.
function resource(path: string[]) {
  const [kind, z, a, b] = path;
  const imagery = kind === "imagery" || kind === "imagery-attribution";
  if (imagery && Number(z) > 5) return;
  if (!/^(?:0|[1-9]|1[0-6])$/.test(z)) return;
  const query = new URLSearchParams({
    "api-version": "2024-04-01", tilesetId: imagery ? "microsoft.imagery" : "microsoft.base", zoom: z,
  });
  if ((kind === "tile" || kind === "imagery") && path.length === 4) {
    const valid = (s: string) => /^(?:0|[1-9]\d{0,4})$/.test(s) && Number(s) < 2 ** Number(z);
    if (!valid(a) || !valid(b)) return;
    query.set("x", a);
    query.set("y", b);
    if (imagery) query.set("tileSize", "256");
    else query.set("language", "en-US");
  } else if ((kind === "attribution" || kind === "imagery-attribution") && path.length === 3) {
    const values = a.split(",");
    if (values.length !== 4 || values.some(v => !/^-?\d{1,3}(?:\.\d{1,6})?$/.test(v))) return;
    const [w, s, e, n] = values.map(Number);
    if (w < -180 || e > 180 || s < -90 || n > 90 || w >= e || s >= n) return;
    query.set("bounds", a);
  } else return;
  const endpoint = path.length === 4 ? "tile" : "attribution";
  return "https://atlas.microsoft.com/map/" + endpoint + "?" + query;
}

// One zoom traverses many tiles. Limit bursts per address as well as total
// use per web instance, including clients without a trusted ingress header.
const clients = new Map<string, number>();
let minute = -1;
let total = 0;
function admit(request: Request) {
  const now = Math.floor(Date.now() / 60_000);
  if (now !== minute) {
    minute = now;
    clients.clear();
    total = 0;
  }
  const ip = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";
  const count = clients.get(ip) ?? 0;
  if (count >= 2_400 || total >= 8_000) return false;
  clients.set(ip, count + 1);
  total++;
  return true;
}

function fail(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(request: Request) {
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin") return fail(403);
  const path = new URL(request.url).pathname.slice("/api/trip-map/".length).split("/");
  const url = resource(path);
  if (!url || new URL(request.url).search) return fail(400);
  const key = env.AZURE_MAPS_KEY;
  if (!key) return fail(503);
  if (request.signal.aborted) return fail(499);
  if (!admit(request)) return fail(429);

  // A fast camera move cancels obsolete requests. Retry a transient upstream
  // failure only once within the original deadline and request budget.
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(8_000)]);
  const load = () => fetch(url, {
    headers: { "subscription-key": key }, signal, cache: "no-store", redirect: "error",
  });
  try {
    let result = await load().catch(() => null);
    if ((!result || result.status >= 500) && !signal.aborted && admit(request)) {
      void result?.body?.cancel();
      result = await load();
    }
    if (request.signal.aborted) return fail(499);
    if (!result) return fail(signal.aborted ? 504 : 502);
    if (!result.ok) {
      void result.body?.cancel();
      return fail(result.status === 404 || result.status === 429 ? result.status : 502);
    }
    if (path[0] === "attribution" || path[0] === "imagery-attribution") {
      const data = await result.json();
      if (!Array.isArray(data?.copyrights)) return fail(502);
      // Only return credit text. Never inject provider HTML into a page.
      const credits = data.copyrights.filter((s: unknown) => typeof s === "string")
        .map((s: string) => s.replace(/<[^>]*>/g, "").replaceAll("&copy;", "©").replaceAll("&amp;", "&"));
      return Response.json(credits, { headers: { "Cache-Control": "no-store" } });
    }
    const cache = result.headers.get("cache-control") ?? "";
    const ttl = cache.match(/\bmax-age=(\d+)/i)?.[1];
    return new Response(result.body, {
      headers: {
        "Content-Type": path[0] === "imagery" ? "image/jpeg" : "application/vnd.mapbox-vector-tile",
        "Cache-Control": ttl && !/no-store|no-cache/i.test(cache)
          ? "private, max-age=" + Math.min(86_400, Number(ttl)) : "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    if (request.signal.aborted) return fail(499);
    return fail(signal.aborted ? 504 : 502);
  }
}
