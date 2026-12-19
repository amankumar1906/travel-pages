import type { Point } from "./play-trip";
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

/** During a move, the camera tracks a softened version of the same path as
 * the marker. This preserves sharp corners in the ink without jerking the view. */
export function cameraAt(film: Film, frame: FilmFrame, width: number, height: number): Shot {
  const { scene, progress: t, head } = frame;
  const { place, kind } = scene;
  const previous = film.places[place.id - 1];
  const origin: Point = film.places.find(p => p.point)?.point ?? [0, 20];
  const center = place.point ?? origin;
  const target = street(place, center, 0);
  const start = street(previous ?? place, previous?.point ?? center, 1);
  const arrival = kind === "move" && place.overnightTravel ? morning(target) : target;
  const departure = kind === "move" && place.fromStay ? morning(start) : start;
  if (kind === "intro") {
    const f = smooth((t - .13) / .87);
    return {
      center: [center[0] - 29 * (1 - f) ** 6, center[1] * (1 - .17 * (1 - f) ** 6)],
      zoom: mix(clamp(Math.log2(Math.min(width, height) / 192), .6, 1.85), arrival.zoom, f),
      pitch: arrival.pitch * smooth((f - .65) / .35),
      bearing: mix(-28, arrival.bearing, f),
    };
  }
  if (kind === "outro") {
    const points = film.places.flatMap(p => p.leg?.points ?? (p.point ? [p.point] : []));
    const end = overview(points.length ? points : [origin], width, height);
    const f = smooth(t / .9);
    const shot = dissolve(street(place, center, 1), end, f);
    shot.center = between(center, end.center, f ** Math.max(1.15, (16 - end.zoom) / 2.15));
    return shot;
  }
  if (kind === "chapter") {
    if (place.fromStay || place.overnightTravel) {
      // Rise from the roof during the title. The following move picks up
      // exactly where this camera leaves off, before drawing the new route.
      const base = place.fromStay ? departure : arrival;
      const high = morning(base);
      return place.fromStay ? dissolve(base, high, smooth(t)) : dissolve(high, base, smooth(t));
    }
    const wide = overview([departure.center, center], width, height);
    const hold = wide.zoom < 7 ? .36 : .22;
    const travel = smooth((t - hold) / (1 - hold * 2));
    const shot = dissolve(departure, arrival, travel);
    const up = smooth(Math.min(t, 1 - t) / .49);
    shot.zoom = mix(shot.zoom, wide.zoom - .65, up);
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
  return street(place, center, smooth(t));
}
