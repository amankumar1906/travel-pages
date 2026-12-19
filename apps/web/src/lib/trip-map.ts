import { addProtocol, LngLat, Map as MapLibre } from "maplibre-gl";
import { attachAttribution, tripMapStyle } from "./trip-map-style";
import type { Point } from "./play-trip";
import { tileQueue, upcomingTiles } from "./trip-tiles";
import { cameraAt } from "./trip-camera";
import { clamp, longitudeNear, smooth, type Film, type FilmFrame, type Place } from "./trip-film";

// The protocol runs on the main thread and is shared by vector workers.
addProtocol("tripvector", tileQueue());
const blue = "#1362ff";
type Surface = {
  container: HTMLElement;
  ink: HTMLCanvasElement;
  credits: HTMLElement;
  vehicle: HTMLElement;
};
type Pixel = { x: number; y: number };

/** Composite the ink at the map's current projection on its render event. No
 * GeoJSON worker round trip per frame, and no delay between turns and the dot. */
function draw(map: MapLibre, surface: Surface, film: Film, frame: FilmFrame) {
  const { ink: canvas, vehicle } = surface;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const { clientWidth: w, clientHeight: h } = canvas;
  const scale = Math.min(2, devicePixelRatio);
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const { scene: { kind, place }, head, progress: t } = frame;
  if (kind === "intro" && t < .77) return;
  const origin = map.getCenter().lng;
  const globe = map.getZoom() < 7;
  const project = ([x, y]: Point) => {
    const pos = new LngLat(longitudeNear(x, origin), y);
    if (globe && map.transform.isLocationOccluded(pos)) return null;
    return map.project(pos);
  };
  const dot = ({ x, y }: Pixel, radius: number, fill: string) => {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
  };

  const trace = (p: Place) => {
    const { leg } = p;
    if (!leg || p.id > place.id) return;
    const moving = p === place && kind === "move" && !!head;
    const count = moving ? frame.segment : leg.points.length;
    const current = p.day === place.day && kind !== "chapter";
    const overview = kind === "outro";
    if (!current && map.getZoom() > 15) return;
    const width = current ? (overview ? 3.8 : 5.5) : overview ? 3.8 : 3;
    ctx.beginPath();
    let prev: Pixel | undefined;
    for (let i = 0; i < count + (moving ? 1 : 0); i++) {
      const pos = project(i < count ? leg.points[i] : head!);
      if (!pos) { prev = undefined; continue; }
      if (!prev || Math.abs(prev.x - pos.x) > w * 1.8 || Math.abs(prev.y - pos.y) > h * 1.8) {
        ctx.moveTo(pos.x, pos.y);
      } else {
        ctx.lineTo(pos.x, pos.y);
      }
      prev = pos;
    }
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.setLineDash(leg.illustration ? [3, 9] : []);
    ctx.lineWidth = width + 3.5;
    ctx.strokeStyle = "#fffffff0";
    ctx.stroke();
    ctx.lineWidth = width;
    ctx.strokeStyle = current || overview ? blue : "#7186a599";
    ctx.stroke();
    ctx.setLineDash([]);
  };
  for (const p of film.places) trace(p);

  const end = kind === "outro";
  for (const p of film.places) {
    if (!p.point || (!end && (p.id > place.id || p.day !== place.day || kind === "chapter"))) continue;
    if (p === place && !end && kind !== "move") continue;
    const pos = project(p.point);
    if (!pos) continue;
    dot(pos, end ? 6 : 7, "#fff");
    dot(pos, end ? 4 : 4.5, p === place && !end ? "#1a2840" : blue);
  }

  if (!head || end || kind === "chapter") return;
  const pos = project(head);
  if (!pos) {
    vehicle.style.transform = "translate(-100px,-100px)";
    return;
  }
  if (kind === "move") {
    if (place.leg?.mode) {
      vehicle.style.transform = "translate3d(" + pos.x + "px," + pos.y + "px,0) translate(-50%,-50%)";
      return;
    }
    dot(pos, 23, "#115dff29");
    ctx.shadowColor = "#0c328c66";
    ctx.shadowBlur = 10;
    dot(pos, 12, "#fff");
    ctx.shadowBlur = 0;
    dot(pos, 8.8, blue);
    dot(pos, 3, "#fff");
    return;
  }

  // A small departure pin grows out of the arrival point.
  const size = kind === "intro" ? smooth((t - .77) / .23) : 1;
  if (size <= 0) return;
  ctx.save();
  ctx.translate(pos.x, pos.y);
  ctx.scale(size, size);
  const pulse = kind === "stop" ? t : 0;
  dot({ x: 0, y: 0 }, 15 + 30 * pulse, "rgba(21,96,255," + (.23 * (1 - pulse)) + ")");
  dot({ x: 0, y: 0 }, 7, "white");
  dot({ x: 0, y: 0 }, 4.5, blue);
  ctx.translate(0, -8);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.bezierCurveTo(-4, -5, -21, -19, -21, -32);
  ctx.arc(0, -32, 21, Math.PI, 2 * Math.PI);
  ctx.bezierCurveTo(21, -19, 4, -5, 0, 0);
  ctx.fillStyle = blue;
  ctx.shadowColor = "#073bb765";
  ctx.shadowOffsetY = 4;
  ctx.shadowBlur = 9;
  ctx.fill();
  ctx.shadowColor = "transparent";
  ctx.lineWidth = 3;
  ctx.strokeStyle = "white";
  ctx.stroke();
  ctx.font = 'bold 17px "DM Sans Variable", sans-serif';
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "white";
  ctx.fillText(String(place.index + 1), 0, -31);
  ctx.restore();
}

export function startMap(surface: Surface, film: Film, first: FilmFrame, onExplore: () => void,
  onReady: () => void, onFailure: () => void) {
  const { container, credits } = surface;
  const camera = (frame: FilmFrame) => cameraAt(film, frame, container.clientWidth, container.clientHeight);
  const upcoming = upcomingTiles();
  const tiles = location.origin + "/api/trip-map/tile/";
  const map = new MapLibre({
    container, style: tripMapStyle(location.origin), ...camera(first),
    transformRequest: url => {
      // Let HTTP cache hits bypass the network queue during a fast zoom.
      const tile = url.slice(tiles.length);
      if (!url.startsWith(tiles) || upcoming.prepared(tile)) return { url };
      return { url: "tripvector://" + tile };
    },
    attributionControl: false, maxPitch: 50, maxZoom: 19, pitchWithRotate: false,
    cancelPendingTileRequestsWhileZooming: false, maxTileCacheZoomLevels: 12,
    keyboard: false, fadeDuration: 180, canvasContextAttributes: { antialias: true },
  });
  const detach = attachAttribution(map, credits);
  if (first.scene.kind === "intro") upcoming.prepare(first.scene.place.point, true);
  let frame = first;
  let started = false;
  let exploring = false;
  let errors = 0;
  map.on("movestart", e => {
    if (e.originalEvent) {
      exploring = true;
      onExplore();
    }
  });
  map.on("render", () => draw(map, surface, film, frame));
  map.on("error", e => {
    if (e.error?.name === "AbortError" || ("sourceId" in e && e.sourceId === "satellite")) return;
    if (++errors > 6 && !started) onFailure();
  });
  map.on("webglcontextlost", onFailure);
  map.on("sourcedata", e => {
    if (!started && e.sourceId === "atlas" && e.tile) {
      started = true;
      onReady();
    }
  });
  function present(next: FilmFrame) {
    if (next.scene !== frame.scene && next.scene.kind === "stop" &&
        next.scene.start === frame.scene.start + frame.scene.duration) {
      upcoming.prepare(film.places[next.scene.place.id + 1]?.point ?? null);
    }
    frame = next;
    const shot = camera(frame);
    const bottom = clamp(container.clientHeight * .16, 65, 142);
    const padding = { top: 0, left: 0, bottom, right: 0 };
    if (exploring && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      exploring = false;
      map.easeTo({ ...shot, padding, duration: 420 });
    } else {
      exploring = false;
      map.jumpTo({ ...shot, padding });
    }
  }
  const observer = new ResizeObserver(() => {
    map.resize();
    if (!exploring) present(frame);
  });
  observer.observe(container);
  return {
    present,
    // A manually explored view eases back to the path before the next shot.
    returning: () => !exploring && map.isEasing(),
    destroy() {
      observer.disconnect();
      upcoming.dispose();
      detach();
      map.remove();
    },
  };
}
