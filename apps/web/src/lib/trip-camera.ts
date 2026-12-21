import type { Point } from "@itinerary/shared/play-trip";
import { between, clamp, frameAt, longitudeNear, mix, smooth, type Film, type FilmFrame, type Place } from "./trip-film";

type Shot = { center: Point; zoom: number; bearing: number; pitch: number };

function dissolve(a: Shot, b: Shot, t: number): Shot {
  return {
    center: between(a.center, b.center, t),
    zoom: mix(a.zoom, b.zoom, t),
    bearing: mix(a.bearing, b.bearing, t),
    pitch: mix(a.pitch, b.pitch, t),
  };
}

const mercatorY = (lat: number) => Math.asinh(Math.tan(clamp(lat, -85, 85) * Math.PI / 180));
function overview(points: Point[], width: number, height: number): Shot {
  let west = points[0][0], east = west, south = Infinity, north = -Infinity;
  for (const [x, y] of points) {
    const lon = longitudeNear(x, points[0][0]);
    west = Math.min(west, lon);
    east = Math.max(east, lon);
    south = Math.min(south, y);
    north = Math.max(north, y);
  }
  const dx = (east - west) / 360;
  const dy = (mercatorY(north) - mercatorY(south)) / (2 * Math.PI);
  const zoom = Math.log2(Math.min(width * .7 / dx, Math.max(90, height - 295) / dy) / 512);
  return { center: [(west + east) / 2, (south + north) / 2], zoom: clamp(zoom, .5, 14.45), pitch: 0, bearing: 0 };
}

function street(place: Place, center: Point, t: number): Shot {
  const start = place.id % 2 ? 9 : -13;
  return { center, zoom: mix(16.15, 16.53, t), pitch: mix(40, 47, t), bearing: start + t * 7 };
}

function morning(shot: Shot): Shot {
  return { ...shot, zoom: 14.12, bearing: shot.bearing + 16, pitch: 18 };
}

// Computing the full bounds can touch thousands of path vertices. The route
// is fixed for one viewing, so only a viewport change needs a new fit.
const fits = new WeakMap<Film, { width: number; height: number; trip: Shot; days: Map<number, Shot> }>();
function bounds(film: Film, width: number, height: number) {
  const prior = fits.get(film);
  if (prior?.width === width && prior.height === height) return prior;
  const points = film.places.flatMap(p => p.leg?.points ?? (p.point ? [p.point] : []));
  const trip: Shot = points.length ? overview(points, width, height)
    : { center: [0, 20], zoom: 1, pitch: 0, bearing: 0 };
  const days = new Map<number, Shot>();
  for (const { day } of film.chapters) {
    // Only actual stops belong in this day's frame. An overnight journey
    // arriving from another city would otherwise stretch it across both.
    const pins = film.places.flatMap(p => p.day === day && p.point ? [p.point] : []);
    if (pins.length) {
      const area = overview(pins, width, height);
      days.set(day, { ...area, zoom: Math.min(12.8, area.zoom) });
    }
  }
  const fit = { width, height, trip, days };
  fits.set(film, fit);
  return fit;
}

// Keep the close-up in frame as the camera pulls back. Move laterally only
// once there is room to travel, and reverse that motion for a push in.
function approach(wide: Shot, close: Shot, f: number): Shot {
  if (wide === close || f === 0) return wide;
  if (f === 1) return close;
  const shot = dissolve(wide, close, f);
  shot.center = between(close.center, wide.center, (1 - f) ** Math.max(1.15, (close.zoom - wide.zoom) / 2.15));
  return shot;
}

/** During a move, the camera tracks a softened version of the same path as
 * the marker. This preserves sharp corners in the ink without jerking the view. */
export function cameraAt(film: Film, frame: FilmFrame, width: number, height: number): Shot {
  const { scene, progress: t, head } = frame;
  const { place, kind } = scene;
  const previous = film.places[place.id - 1];
  const { trip, days } = bounds(film, width, height);
  const at = (p: Place, progress: number) => p.point ? street(p, p.point, progress) : days.get(p.day) ?? trip;
  const target = at(place, 0);
  const start = at(previous ?? place, 1);
  const arrival = kind === "move" && place.overnightTravel ? morning(target) : target;
  const departure = kind === "move" && place.fromStay ? morning(start) : start;
  if (kind === "intro") {
    const wide = trip;
    const f = smooth((t - .13) / .87);
    if (f === 1) return wide;
    return {
      center: [wide.center[0] - 29 * (1 - f) ** 6, wide.center[1] * (1 - .17 * (1 - f) ** 6)],
      zoom: mix(clamp(Math.log2(Math.min(width, height) / 192), .6, 1.85), wide.zoom, f),
      pitch: 0, bearing: mix(-28, 0, f),
    };
  }
  if (kind === "overview") {
    return approach(trip, arrival, smooth((t - .41) / .59));
  }
  if (kind === "outro") {
    return approach(trip, at(place, 1), 1 - smooth(t / .9));
  }
  if (kind === "chapter") {
    if (place.fromStay || place.overnightTravel) {
      // Rise from the roof during the title. The following move picks up
      // exactly where this camera leaves off, before drawing the new route.
      const base = place.fromStay ? departure : arrival;
      const high = morning(base);
      return place.fromStay ? dissolve(base, high, smooth(t)) : dissolve(high, base, smooth(t));
    }
    if (departure === arrival) return arrival;
    const wide = overview([departure.center, arrival.center], width, height);
    const zoom = Math.max(.5, Math.min(wide.zoom - .65, departure.zoom, arrival.zoom));
    const hold = zoom < 7 ? .36 : .22;
    const travel = smooth((t - hold) / (1 - hold * 2));
    const shot = dissolve(departure, arrival, travel);
    const up = smooth(Math.min(t, 1 - t) / .49);
    shot.zoom = mix(shot.zoom, zoom, up);
    shot.pitch *= 1 - up;
    return shot;
  }
  if (kind === "move" && head && place.leg) {
    const { length } = place.leg;
    const second = scene.start + scene.duration * t;
    const radius = scene.duration * (length > 15000 ? .01 : .07);
    const before = frameAt(film, Math.max(scene.start, second - radius)).head!;
    const after = frameAt(film, Math.min(scene.start + scene.duration - .01, second + radius)).head!;
    const track = between(head, between(before, after, .5), .62);
    const low = clamp(Math.log2(78_271 * Math.cos(track[1] * Math.PI / 180) *
      Math.min(width, height) * 1.05 / length), 1.2, 15.96);
    const out = smooth(t / .38), back = smooth((1 - t) / .38);
    const shot = dissolve(departure, arrival, smooth(t));
    const anchor = t < .5 ? departure.center : arrival.center;
    shot.center = between(anchor, track, smooth(Math.min(t, 1 - t) / .095));
    shot.zoom = mix(shot.zoom, low, out * back);
    shot.pitch = mix(shot.pitch, clamp((low - 8) * 4, 0, 30), out * back);
    return shot;
  }
  const current = at(place, smooth(t));
  const next = film.places[place.id + 1];
  // A missing pin has no move scene on either side. Ease into the next
  // framing before its card appears, so seeking directly to it also works.
  if (t <= .5 || !next || next.day !== place.day || next.leg) return current;
  const destination = at(next, 0);
  const f = smooth(2 * t - 1);
  if (!next.point) return approach(destination, current, 1 - f);
  if (!place.point) return approach(current, destination, f);
  return dissolve(current, destination, f);
}
