import type { ExpressionSpecification, LayerSpecification, Map as LibreMap, StyleSpecification } from "maplibre-gl";

const source = "atlas";

// Paint expressions let the timeline change the light without swapping the
// map style, reloading vector tiles or changing the placement of labels.
function light(day: string, dusk: string, night: string): ExpressionSpecification {
  return ["interpolate", ["linear"], ["number", ["global-state", "night"], 0],
    0, day, .3, dusk, 1, night];
}
const paper = (day: string): ExpressionSpecification => [
  "interpolate", ["linear"], ["number", ["global-state", "night"], 0],
  0, day, .3, "#e8b393", .62, "#765971", 1, "#192942",
];
const park = (day: string) => light(day, "#a7aa83", "#123337");
const water = (day: string) => light(day, "#849fb8", "#06172c");
const pavement = (day: string) => light(day, "#ffdfb1", "#536585");

function area(layer: string, color: string | ExpressionSpecification): LayerSpecification {
  if (typeof color === "string") {
    if (layer === "road_hd" || layer === "walkway") color = pavement(color);
    else if (["land_cover_grass", "reserve", "national_park", "playing_field", "cemetery"].includes(layer)) color = park(color);
    else color = paper(color);
  }
  return {
    id: layer, type: "fill", source, "source-layer": layer,
    filter: ["==", ["geometry-type"], "Polygon"],
    paint: { "fill-color": color, "fill-antialias": false },
  };
}

function line(layer: string, color: ExpressionSpecification, width: ExpressionSpecification, suffix = ""): LayerSpecification {
  return {
    id: layer + "-line" + suffix, type: "line", source, "source-layer": layer,
    filter: ["==", ["geometry-type"], "LineString"],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": color, "line-width": width },
  };
}

function labels(layer: string, size: number, color: string, minzoom: number, onRoad = false): LayerSpecification {
  return {
    id: layer + "-label", type: "symbol", source, "source-layer": layer, minzoom,
    filter: ["all", ["has", "name"], ["==", ["geometry-type"], onRoad ? "LineString" : "Point"]],
    layout: {
      "symbol-placement": onRoad ? "line" : "point",
      "symbol-spacing": 400, "text-max-angle": 22, "text-max-width": 12,
      "text-padding": onRoad ? 16 : 22, "text-size": size,
      // MapLibre rasterizes the app's fonts locally, including native scripts.
      "text-font": ["DM Sans Variable", "Helvetica Neue", "Arial"],
      "text-field": ["get", "name"], "text-letter-spacing": size >= 14 ? .06 : .015,
    },
    paint: {
      "text-color": ["step", ["zoom"], "#f8f8f4", 5.8, light(color, "#604945", "#dce3f5")],
      "text-halo-color": ["step", ["zoom"], "rgba(8,21,32,.48)", 5.8,
        light("rgba(255,254,249,.9)", "#eed1b6", "#112238")],
      "text-halo-width": onRoad ? 1.35 : 2, "text-halo-blur": .5,
    },
  };
}

// Azure uses separate polygon and centerline geometries in HD regions like
// Japan, while the standard road network supplies centerlines in other markets.
const roads = ["road", "road_hd"];
function streets(casing: boolean) {
  const extra = casing ? 1.6 : 0;
  const width = (major: number, minor: number): ExpressionSpecification => [
    "match", ["get", "p-entry"], ["controlledAccessHighway", "highway", "majorRoad", "arterialRoad"],
    major + extra, minor + extra,
  ];
  return roads.map(layer => line(layer, casing ? light("#dedcd4", "#bd9a88", "#253d59") : pavement("#fffefa"),
    ["interpolate", ["exponential", 1.45], ["zoom"],
      7, casing ? 0 : .8, 10, width(1.8, .75), 13, width(4.6, 1.9), 16, width(13, 6.8), 19, width(55, 28)],
    casing ? "-edge" : ""));
}

export function tripMapStyle(origin: string): StyleSpecification {
  return {
    version: 8,
    state: { night: { default: 0 } },
    transition: { duration: 0 },
    projection: { type: "globe" },
    sky: {
      "sky-color": "#092138", "horizon-color": "#9bd8fc", "fog-color": "#d7e9ee",
      "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 1, .44, 5, .18, 8, 0],
      "sky-horizon-blend": .2, "horizon-fog-blend": .1,
    },
    light: { anchor: "viewport", color: "#fffdf8", intensity: .34, position: [1.5, 210, 40] },
    sources: {
      satellite: {
        type: "raster", tiles: [origin + "/api/trip-map/imagery/{z}/{x}/{y}"],
        // A 256px image covers one 512px map tile, keeping the intro light.
        tileSize: 512, minzoom: 0, maxzoom: 5,
      },
      [source]: {
        type: "vector", tiles: [origin + "/api/trip-map/tile/{z}/{x}/{y}"], minzoom: 0, maxzoom: 16,
      },
    },
    layers: [
      { id: "paper", type: "background", paint: { "background-color": paper("#f5f2e8") } },
      area("land_cover_urban", "#f1ede6"),
      area("land_cover_grass", "#dceacd"),
      area("land_cover_forest", ["interpolate", ["linear"], ["zoom"], 1, park("#72a486"), 7, park("#b5d7b7")]),
      area("land_cover_snow_and_ice", "#fbfcfb"),
      area("airport", "#e7e6e5"),
      area("national_park", "#bedaaf"),
      area("reserve", "#c4dfbc"),
      area("playing_field", "#bbd9b2"),
      area("cemetery", "#d2e4c6"),
      area("higher_education_facility", "#ede6d6"),
      area("educational_structure", "#ede6d6"),
      area("school", "#ede6d6"),
      area("hospital", "#f2e2de"),
      area("shopping_region", "#f5e8ce"),
      area("water_feature", ["interpolate", ["linear"], ["zoom"], 1, water("#317cb4"), 6, water("#98cee9"), 12, water("#afd9ed")]),
      line("water_feature", water("#acd5e9"), ["interpolate", ["linear"], ["zoom"], 10, .8, 16, 5]),
      line("country_region", light("#c4bfb4", "#ad9284", "#45546c"), ["interpolate", ["linear"], ["zoom"], 1, .65, 9, 1.4]),
      line("admin_division1", light("#dad6ca", "#c3a18f", "#394762"), ["interpolate", ["linear"], ["zoom"], 5, .4, 11, 1.1]),
      ...["railway", "railway_hd"].map(layer =>
        line(layer, light("#cec9c1", "#b09482", "#677993"), ["interpolate", ["linear"], ["zoom"], 9, .8, 16, 2.5])),
      ...streets(true),
      area("road_hd", "#fffefa"),
      area("walkway", "#fffaf1"),
      ...streets(false),
      ...roads.map(layer => ({
        ...line(layer, light("#ffd79200", "#ffd79224", "#ffd792"),
          ["interpolate", ["linear"], ["zoom"], 9, .6, 14, 1.3, 18, 3], "-lit"),
        filter: ["all", ["==", ["geometry-type"], "LineString"],
          ["in", ["get", "p-entry"], ["literal", ["controlledAccessHighway", "highway", "majorRoad", "arterialRoad"]]]],
      } as LayerSpecification)),
      ...["walkway", "trail"].map(layer =>
        line(layer, pavement("#fffdf8"), ["interpolate", ["linear"], ["zoom"], 13, .65, 16, 2.75, 19, 7])),
      // Footprints do not carry heights. A shallow relief adds depth without
      // inventing individual building heights or obscuring the route.
      {
        id: "buildings", type: "fill-extrusion", source, "source-layer": "footprint", minzoom: 15,
        filter: ["==", ["geometry-type"], "Polygon"],
        paint: {
          "fill-extrusion-color": light("#e3e2dd", "#d09985", "#304360"),
          "fill-extrusion-height": ["interpolate", ["linear"], ["zoom"], 15, 0, 16, 5, 17, 8],
          "fill-extrusion-opacity": .72,
        },
      },
      // Globe and long-distance flights use the same low-resolution
      // zoom levels. The street map remains underneath if imagery is missing.
      {
        id: "earth", type: "raster", source: "satellite", maxzoom: 7,
        paint: {
          "raster-opacity": ["interpolate", ["linear"], ["zoom"], 4.75, 1, 5.8, .55, 7, 0],
          "raster-fade-duration": 180,
        },
      },
      ...roads.map(layer => labels(layer, 11, "#827e76", 14, true)),
      labels("reserve", 12, "#507355", 13),
      labels("neighborhood", 13, "#746e62", 12),
      labels("populated_place", 15, "#424b4b", 4),
      labels("country_region", 17, "#394846", 2),
    ],
  };
}

// Round out to a grid at the current tile scale. A small camera drift can
// reuse the previous copyright area. A dateline crossing needs two queries.
function attributionURLs(map: LibreMap) {
  const b = map.getBounds();
  const z = Math.max(0, Math.min(16, Math.floor(map.getZoom())));
  const unit = 360 / 2 ** z;
  const down = (n: number) => Math.floor(n / unit) * unit;
  const up = (n: number) => Math.ceil(n / unit) * unit;
  const west = down(b.getWest()), east = up(b.getEast());
  const w = ((west + 180) % 360 + 360) % 360 - 180;
  const e = w + (east - west);
  const south = Math.max(-90, down(b.getSouth())), north = Math.min(90, up(b.getNorth()));
  const halves = east - west >= 360 ? [[-180, 180]] : e > 180 ? [[w, 180], [-180, e - 360]] : [[w, e]];
  const urls = halves.map(([left, right]) => "/api/trip-map/attribution/" + z + "/" +
    [left, south, right, north].map(n => n.toFixed(6)).join(","));
  if (z < 7) {
    const zoom = Math.min(5, Math.max(0, Math.round(map.getZoom())));
    urls.push("/api/trip-map/imagery-attribution/" + zoom + "/-180,-90,180,90");
  }
  return urls;
}

export function attachAttribution(map: LibreMap, element: HTMLElement) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: AbortController | undefined;
  let last = "";
  let next = 0;
  element.textContent = "Azure Maps";
  async function update() {
    timer = undefined;
    const urls = attributionURLs(map);
    const key = urls.join(";");
    if (last === key) return;
    last = key;
    next = Date.now() + 750;
    active?.abort();
    const controller = new AbortController();
    active = controller;
    try {
      const credits = await Promise.all(urls.map(async url => {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error("Map credits unavailable");
        return await res.json() as string[];
      }));
      if (!controller.signal.aborted) element.textContent = ["Azure Maps", ...new Set(credits.flat())].join(" · ");
    } catch {
      if (!controller.signal.aborted) last = "";
    }
  }

  // jumpTo emits moveend on each animation frame. Coalesce those events but
  // keep updating during long continuous shots. Nothing runs at rest.
  function schedule() {
    if (timer === undefined) timer = setTimeout(update, Math.max(100, next - Date.now()));
  }
  void update();
  map.on("moveend", schedule);
  map.on("resize", schedule);
  return () => {
    map.off("moveend", schedule);
    map.off("resize", schedule);
    clearTimeout(timer);
    active?.abort();
  };
}
