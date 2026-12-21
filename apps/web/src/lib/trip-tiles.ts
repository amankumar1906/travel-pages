import type { Point } from "@itinerary/shared/play-trip";

/** A two-by-two patch at city and district scale. Keep a lower-resolution
 * view available as the camera crosses streets faster than the network. */
export function viewTiles([lng, lat]: Point, intro = false): string[] {
  const y = Math.asinh(Math.tan(Math.min(85.051129, Math.max(-85.051129, lat)) * Math.PI / 180));
  const result: string[] = [];
  for (const z of intro ? [8, 12, 14] : [12, 14]) {
    const n = 2 ** z;
    const left = Math.floor((lng + 180) * n / 360 - .5);
    const top = Math.floor((1 - y / Math.PI) * n / 2 - .5);
    for (const x of [left, left + 1]) for (const row of [top, top + 1]) {
      if (row >= 0 && row < n) result.push([z, (x + n) % n, row].join("/"));
    }
  }
  return result;
}

/** Prime only the next shot, using the same private HTTP cache and expiry
 * as MapLibre. Fetch on a scene change, never on a timer or while scrubbing. */
export function upcomingTiles() {
  const seen = new Set<string>();
  const cancel = new AbortController();
  return {
    prepared: (tile: string) => seen.has(tile),
    prepare(point: Point | null, intro = false) {
      if (!point) return;
      for (const tile of viewTiles(point, intro)) {
        if (seen.has(tile)) continue;
        seen.add(tile);
        void fetch("/api/trip-map/tile/" + tile, { signal: cancel.signal })
          .then(response => response.arrayBuffer()).catch(() => { /* MapLibre can request it on demand. */ });
      }
    },
    dispose: () => cancel.abort(),
  };
}

/** Zooming creates a short burst of vector requests for every scale crossed.
 * Keep obsolete work out of the network queue. MapLibre aborts tiles that are
 * no longer visible, including those waiting for an available slot. */
export function tileQueue(limit = 8) {
  let active = 0;
  const waiting: Array<() => void> = [];
  return async function load({ url }: { url: string }, { signal }: AbortController) {
    if (!/^tripvector:\/\/\d+\/\d+\/\d+$/.test(url)) throw new Error("Invalid vector tile");
    if (active < limit) active++;
    else await new Promise<void>(resolve => waiting.push(resolve));
    try {
      signal.throwIfAborted();
      const response = await fetch("/api/trip-map/tile/" + url.slice("tripvector://".length), { signal });
      if (!response.ok) throw new Error("Map unavailable (" + response.status + ")");
      return { data: await response.arrayBuffer(), cacheControl: response.headers.get("cache-control") };
    } finally {
      const next = waiting.shift();
      if (next) next();
      else active--;
    }
  };
}
