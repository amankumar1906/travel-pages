import type { TravelMode } from "@itinerary/schema";
import type { Doc, Stop } from "./editor";
import type { PlayTrip, Point } from "./play-trip";

type Leg = {
  points: Point[];
  distances: number[];
  length: number;
  illustration: boolean;
  mode?: TravelMode;
};
export type Place = {
  id: number;
  day: number;
  index: number;
  stop: Stop;
  point: Point | null;
  leg?: Leg;
  arrival: number;
};
export type Scene = {
  kind: "intro" | "stop" | "move" | "chapter" | "outro";
  place: Place;
  start: number;
  duration: number;
};
export type Film = { places: Place[]; scenes: Scene[]; duration: number; chapters: Place[] };
export type FilmFrame = {
  scene: Scene;
  progress: number;
  head: Point | null;
  segment: number;
};

const rad = Math.PI / 180;
export const clamp = (x: number, low = 0, high = 1) => Math.max(low, Math.min(x, high));
export const smooth = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const longitudeNear = (x: number, anchor: number) => x + 360 * Math.round((anchor - x) / 360);
export const between = (a: Point, b: Point, t: number): Point =>
  [mix(a[0], longitudeNear(b[0], a[0]), t), mix(a[1], b[1], t)];

function meters(a: Point, b: Point) {
  const h = Math.sin((b[1] - a[1]) * rad / 2) ** 2 +
    Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin((b[0] - a[0]) * rad / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(clamp(h)));
}

/** Spherical interpolation for flights and dashed connections without a street route. */
function arc(a: Point, b: Point): Point[] {
  const angle = meters(a, b) / 6_371_000;
  if (Math.sin(angle) < 1e-6) return [a, b];
  return Array.from({ length: 81 }, (_, i) => {
    const t = i / 80;
    const w = Math.sin(angle * (1 - t)), v = Math.sin(angle * t);
    const x = w * Math.cos(a[1]*rad) * Math.cos(a[0]*rad) + v * Math.cos(b[1]*rad) * Math.cos(b[0]*rad);
    const y = w * Math.cos(a[1]*rad) * Math.sin(a[0]*rad) + v * Math.cos(b[1]*rad) * Math.sin(b[0]*rad);
    const z = w * Math.sin(a[1]*rad) + v * Math.sin(b[1]*rad);
    return [Math.atan2(y, x) / rad, clamp(Math.atan2(z, Math.hypot(x, y)) / rad, -85, 85)];
  });
}

function measure(points: Point[], mode?: TravelMode, illustration = false): Leg {
  const distances = [0];
  for (let i = 1; i < points.length; i++) {
    distances.push(distances[i - 1] + meters(points[i - 1], points[i]));
  }
  return { points, distances, length: distances[distances.length - 1], mode, illustration };
}

/** Make seeking deterministic. A frame is a function of elapsed time, even after a day jump. */
export function buildFilm(doc: Doc, data: PlayTrip): Film {
  const places: Place[] = [], scenes: Scene[] = [], chapters: Place[] = [];
  let duration = 0;
  function add(kind: Scene["kind"], place: Place, ms: number) {
    scenes.push({ kind, place, start: duration, duration: ms });
    duration += ms;
  }
  doc.days.forEach(({ stops }, day) => {
    stops.forEach((stop, index) => {
      const { point, path, mode } = data.days[day].stops[index];
      const place: Place = { id: places.length, day, index, stop, point, arrival: 0 };
      if (index === 0) chapters.push(place);
      const prev = places[places.length - 1];
      if (!prev) add("intro", place, 4600);
      else if (!index) add("chapter", place, 3700);
      else if (prev.point && point && meters(prev.point, point) > 1) {
        const actual = path && path.length > 1;
        place.leg = measure(actual ? path : arc(prev.point, point), mode ?? stop.travel?.mode, !actual);
        const scale = clamp(Math.log2(place.leg.length / 400), 0, 8);
        add("move", place, 3500 + Math.round(scale * 690));
      }
      place.arrival = duration;
      places.push(place);
      add("stop", place, 2450);
    });
  });
  add("outro", places[places.length - 1], 3900);
  return { places, scenes, chapters, duration };
}

export function frameAt(film: Film, time: number): FilmFrame {
  const scene = film.scenes.find(s => s.start + s.duration > time) ?? film.scenes[film.scenes.length - 1];
  const progress = clamp((time - scene.start) / scene.duration);
  const { leg, point } = scene.place;
  if (!leg || scene.kind !== "move") return { scene, progress, head: point, segment: 0 };

  // Ease in and out at the ends. Sampling by vertex count would race across
  // long roads and slow to a crawl on corners with densely spaced points.
  // Long legs need time to leave street level before the marker takes off.
  const hold = .28 * clamp(Math.log2(leg.length / 8000) / 7);
  const journey = clamp((progress - hold) / (1 - 2 * hold));
  const d = leg.length * mix(journey, smooth(journey), .68 + hold);
  let segment = 1;
  while (segment < leg.distances.length - 1 && leg.distances[segment] < d) segment++;
  const before = leg.distances[segment - 1];
  const span = leg.distances[segment] - before;
  const head = between(leg.points[segment - 1], leg.points[segment], span ? (d - before) / span : 0);
  return { scene, progress, head, segment };
}
