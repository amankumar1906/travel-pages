import { it, expect, vi } from "vitest";
import { viewTiles, tileQueue } from "./trip-tiles";

it("covers street entrances with a small set of parent tiles near the upcoming stop", () => {
  const tiles = viewTiles([135.77268, 34.96710]);
  expect(tiles).toContain("14/14371/6491");
  expect(tiles.some(t => t.startsWith("12/"))).toBe(true);
  expect(tiles.length).toBeLessThanOrEqual(8);
});

it("wraps at the date line and keeps tile requests within the poles", () => {
  for (const coord of [[180, 90], [-180, -90], [179.999, 23]]) {
    for (const url of viewTiles([coord[0], coord[1]])) {
      const [z,x,y]=url.split("/").map(Number);
      expect(x >= 0 && x < 2 ** z && y >= 0 && y < 2 ** z).toBe(true);
    }
  }
});


it("bounds the number of pending tile requests and drops stale frames before fetching them", async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(url);
    await gate;
    return new Response(new Uint8Array([1, 3, 5]));
  });
  try {
    const queue = tileQueue(2);
    const obsolete = new AbortController();
    const load = (x: number, abort = new AbortController()) =>
      queue({ url: "tripvector://4/" + x + "/2" }, abort);
    const loaded = [load(1), load(2)];
    const stale = load(3, obsolete).catch(error => error.name);
    loaded.push(load(4));
    obsolete.abort();
    expect(calls.length).toBe(2);
    release();
    await Promise.all(loaded);
    expect(await stale).toBe("AbortError");
    expect(calls).toEqual([1, 2, 4].map(x => "/api/trip-map/tile/4/" + x + "/2"));
  } finally {
    release();
    vi.unstubAllGlobals();
  }
});
