import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import database from "../../../../packages/kyoto/kyoto-places.json" with { type: "json" };
import type { Point } from "@itinerary/shared/play-trip";

const names: Record<string, number[]> = database.places;
const clean = (s: string) => s.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "");
const key = (s: string) => clean(s).replace(/[^\p{Letter}\p{Number}]/gu, "");
const local = /(?:^|,\s*)(?:kyoto(?:[ -](?:shi|city))?|(?:fushimi|higashiyama|sakyo|ukyo|nakagyo|shimogyo|kamigyo|nishikyo|yamashina)[ -](?:ward|ku))(?:,?\s*japan)?$/;

/** Exact local names and aliases only. Never turn a whole district into a pin. */
export function kyotoPoint(name: string, address = ""): Point | null {
  const context = clean(address.trim());
  // A country alone is too vague. Permit only a known landmark with a short
  // Japanese address, and never override an explicitly different city.
  const japan = /^([^,]+,\s*)?japan$/.test(context) &&
    (context === "japan" || database.landmarks.includes(key(context.split(",")[0])));
  const city = local.test(context) || context.includes("京都市");
  if (!city && !japan && (context || !/\bkyoto\b/.test(clean(name)))) return null;

  const location = name.split(/\b(?:at|near|in)\s+/i).pop()!;
  // The planner sometimes gives both names, e.g. Yasaka Pagoda (Hōkan-ji).
  // Only join exact local aliases that point to the same site.
  const pair = location.match(/^(.+?)\s*\(([^()]+)\)$/u);
  if (pair && city) {
    const [a, b] = pair.slice(1).map(part => names[key(part)]);
    if (a && b && Math.hypot(a[0] - b[0], a[1] - b[1]) < .00025) return [a[0], a[1]];
  }
  for (const candidate of [name, location, address.split(",")[0]]) {
    const token = key(candidate);
    if (japan && !city && !database.landmarks.includes(token)) continue;
    const xy = Object.hasOwn(names, token) && names[token];
    if (xy) return [xy[0], xy[1]];
  }
  return null;
}

type Graph = { xy: number[]; offsets: Uint32Array; links: number[] };
let network: Promise<Graph | null> | undefined;

async function load(): Promise<Graph> {
  const bytes = await readFile(new URL("../../../../packages/kyoto/kyoto-walk.json.gz", import.meta.url));
  const { xy, degree, links } = JSON.parse((await promisify(gunzip)(bytes)).toString());
  const offsets = new Uint32Array(degree.length + 1);
  for (let i = 0; i < degree.length; i++) offsets[i + 1] = offsets[i] + degree[i];
  return { xy, offsets, links };
}

// Coordinates in microdegrees on a tangent plane at 35° N. Scale longitude
// to the local latitude so edge costs and the A* heuristic use the same metric.
const scale = Math.cos(35 * Math.PI / 180);
const inside = ([x, y]: Point) => x >= 135.654 && x <= 135.803 && y >= 34.959 && y <= 35.045;

function nearest(xy: number[], [x, y]: Point) {
  let best = (120 / .1112) ** 2; // metres to squared microdegrees
  let id = -1;
  for (let i = 0; i < xy.length; i += 2) {
    const d = ((xy[i] - x * 1e6) * scale) ** 2 + (xy[i + 1] - y * 1e6) ** 2;
    if (d < best) {
      best = d;
      id = i / 2;
    }
  }
  return id;
}

type Candidate = { node: number; cost: number; score: number };

// Binary min-heap. An improved route can enqueue a node a second time. Ignore
// the outdated entry when it is eventually removed from the frontier.
class Frontier {
  items: Candidate[] = [];
  push(item: Candidate) {
    let i = this.items.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[parent].score <= item.score) break;
      this.items[i] = this.items[parent];
      i = parent;
    }
    this.items[i] = item;
  }
  pop() {
    const first = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length) {
      let i = 0;
      while (i * 2 + 1 < this.items.length) {
        let child = i * 2 + 1;
        if (this.items[child + 1]?.score < this.items[child].score) child++;
        if (this.items[child].score >= last.score) break;
        this.items[i] = this.items[child];
        i = child;
      }
      this.items[i] = last;
    }
    return first;
  }
}

function route({ xy, offsets, links }: Graph, start: number, end: number): Point[] | null {
  const distance = (a: number, b: number) =>
    Math.hypot((xy[2 * a] - xy[2 * b]) * scale, xy[2 * a + 1] - xy[2 * b + 1]);
  const open = new Frontier();
  const costs = new Float64Array(xy.length / 2).fill(Infinity);
  const parent = new Int32Array(xy.length / 2);
  costs[start] = 0;
  open.push({ node: start, cost: 0, score: distance(start, end) });
  while (open.items.length) {
    const { node, cost } = open.pop();
    if (cost > costs[node]) continue;
    if (node === end) {
      const path: Point[] = [];
      for (let i = node; ; i = parent[i]) {
        path.push([xy[2 * i] / 1e6, xy[2 * i + 1] / 1e6]);
        if (i === start) return path.reverse();
      }
    }
    for (let i = offsets[node]; i < offsets[node + 1]; i++) {
      const next = node + links[i];
      const candidate = cost + distance(node, next);
      if (candidate >= costs[next]) continue;
      parent[next] = node;
      costs[next] = candidate;
      open.push({ node: next, cost: candidate, score: candidate + distance(next, end) });
    }
  }
  return null;
}

/** Returns only OSM edges. Both endpoints must snap to the connected foot network. */
export async function kyotoWalk(a: Point, b: Point): Promise<Point[] | null> {
  if (!inside(a) || !inside(b)) return null;
  const graph = await (network ??= load().catch(() => null));
  if (!graph) return null;
  const start = nearest(graph.xy, a);
  const end = nearest(graph.xy, b);
  if (start < 0 || end < 0 || start === end) return null;
  return route(graph, start, end);
}
