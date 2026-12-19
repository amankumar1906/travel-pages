"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MapPin, Minus, Plus, X } from "lucide-react";
import type { Map as LibreMap } from "maplibre-gl";
import type { PlacePoint } from "@/lib/places";
import { attachAttribution, tripMapStyle } from "@/lib/trip-map-style";
import { PlaceInput, searchPlaces, type Area } from "./PlaceInput";
import "maplibre-gl/dist/maplibre-gl.css";
import dialogStyles from "./stop-dialog.module.css";
import styles from "./location.module.css";

type Props = {
  pin?: PlacePoint;
  area: Area;
  center?: PlacePoint;
  query: string;
  onClose: () => void;
  onConfirm: (point: PlacePoint) => void;
};

function coords(point: PlacePoint) {
  return point.lat.toFixed(6) + ", " + point.lon.toFixed(6);
}

function parseCoords(text: string) {
  const match = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*$/.exec(text);
  if (!match) return;
  const lat = Number(match[1]), lon = Number(match[2]);
  if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon };
}

export function PinDialog({ pin, area, center, query, onClose, onConfirm }: Props) {
  const uid = useId();
  const modal = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const credits = useRef<HTMLDivElement>(null);
  const map = useRef<LibreMap>(null);
  const interacted = useRef(false);
  const pendingView = useRef<{ point: PlacePoint; zoom: number } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [search, setSearch] = useState("");
  const [location, setLocation] = useState(pin ? coords(pin) : "");
  const [typing, setTyping] = useState(false);
  // A visit to View pin alone should not round the saved position.
  const point = pin && location === coords(pin) ? { lat: pin.lat, lon: pin.lon } : parseCoords(location);
  const [initial] = useState({ pin, area, center, query });

  useLayoutEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    dialog.focus({ preventScroll: true });
    return () => dialog.close();
  }, []);

  // Only this editor loads the interactive map. A suggested city sets the
  // viewport, never the saved coordinates. Don't move a map someone is using.
  useEffect(() => {
    const cancel = new AbortController();
    let detach: (() => void) | undefined;
    const { pin, area, center, query } = initial;
    const timeout = setTimeout(() => setState("failed"), 12000);
    function fail() {
      clearTimeout(timeout);
      if (!cancel.signal.aborted) setState("failed");
    }
    async function mount() {
      const { Map } = await import("maplibre-gl");
      if (cancel.signal.aborted) return;
      const seed = pendingView.current?.point ?? pin ?? center ?? area.near;
      const style = tripMapStyle(window.location.origin);
      style.projection = { type: "mercator" };
      const instance = new Map({
        container: canvas.current!, style, center: seed ? [seed.lon, seed.lat] : [0, 20],
        zoom: pendingView.current?.zoom ?? (pin ? 16 : seed ? 12 : 0.5), maxZoom: 19, maxPitch: 0,
        dragRotate: false, attributionControl: false, touchPitch: false,
      });
      map.current = instance;
      instance.touchZoomRotate.disableRotation();
      instance.getCanvas().setAttribute("aria-label", "Pin location. Use arrow keys to move the map.");
      detach = attachAttribution(instance, credits.current!);
      instance.on("webglcontextlost", fail);
      instance.on("sourcedata", e => {
        if (e.sourceId === "atlas" && e.tile && !cancel.signal.aborted) {
          clearTimeout(timeout);
          setState("ready");
        }
      });
      // Wheel and pinch zoom can move the point under the fixed marker.
      // Ignore zoom around the same center and programmatic camera moves.
      let previous = instance.getCenter().wrap();
      let gesture = false;
      instance.on("movestart", e => {
        if (e.originalEvent) {
          interacted.current = true;
          gesture = true;
        }
      });
      instance.on("moveend", () => {
        const current = instance.getCenter().wrap();
        if (gesture && !cancel.signal.aborted && previous.distanceTo(current) > .01) {
          setLocation(coords({ lat: current.lat, lon: current.lng }));
        }
        previous = current;
        gesture = false;
      });
      instance.on("click", e => {
        interacted.current = true;
        instance.jumpTo({ center: e.lngLat });
        const { lng, lat } = e.lngLat.wrap();
        setLocation(coords({ lat, lon: lng }));
      });
      if (pin || center || interacted.current) return;
      // If an informal meeting point doesn't match, open near another stop
      // in the same day so the user doesn't have to start at world scale.
      const context = area.context?.trim();
      for (const text of [query, !area.near && context !== query && context]) {
        if (!text || text.length < 2) continue;
        const result = await searchPlaces(text, text === query ? area : {}, cancel.signal).catch(() => null);
        if (interacted.current || cancel.signal.aborted) return;
        const focus = result?.results[0] ?? result?.center;
        if (focus) {
          instance.jumpTo({ center: [focus.lon, focus.lat], zoom: text === query && result?.results.length ? 15 : 12 });
          break;
        }
      }
    }
    void mount().catch(fail);
    return () => {
      cancel.abort();
      clearTimeout(timeout);
      detach?.();
      map.current?.remove();
      map.current = null;
    };
  }, [initial]);

  function goTo(p: PlacePoint, exact: boolean) {
    interacted.current = true;
    const zoom = exact ? 16 : 12;
    pendingView.current = { point: p, zoom };
    map.current?.jumpTo({ center: [p.lon, p.lat], zoom });
    setLocation(exact ? coords(p) : "");
    setSearch("");
    map.current?.getCanvas().focus({ preventScroll: true });
  }

  return createPortal(
    <dialog ref={modal} className={dialogStyles.dialog + " " + styles.picker} aria-labelledby={uid}
      onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}
      onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) onClose(); }}>
      <section className={dialogStyles.form}>
        <div className={dialogStyles.header}>
          <h2 id={uid}>{pin ? "Adjust pin" : "Drop a pin"}</h2>
          <button type="button" className={dialogStyles.close} aria-label="Close map" onClick={onClose}><X size={19} /></button>
        </div>
        <label className="visually-hidden" htmlFor={uid + "-search"}>Find an area on the map</label>
        <PlaceInput id={uid + "-search"} value={search} area={area}
          onChange={text => { interacted.current = true; setSearch(text); }}
          onPick={p => goTo(p, true)} onArea={p => goTo(p, false)} />
        <div className={styles.map} hidden={state === "failed" || typing}>
          <div ref={canvas} className={styles.canvas} />
          {state === "loading" && <span className={styles.loading} role="status">Loading map…</span>}
          <MapPin className={styles.marker} size={34} strokeWidth={1.7} fill="#bb4c27" color="white" aria-hidden="true" />
          <div className={styles.zoom}>
            <button type="button" aria-label="Zoom in" onClick={() => { interacted.current = true; map.current?.zoomIn(); }}><Plus size={18} /></button>
            <button type="button" aria-label="Zoom out" onClick={() => { interacted.current = true; map.current?.zoomOut(); }}><Minus size={18} /></button>
          </div>
          <div className={styles.credits} ref={credits} />
        </div>
        {state === "failed" && <p role="status" className="hint">Map unavailable. You can enter coordinates or go back and save without a pin.</p>}
        {typing || state === "failed"
          ? <div className="field">
              <label className="label" htmlFor={uid + "-coords"}>Latitude, longitude</label>
              <input id={uid + "-coords"} className="input" value={location} autoComplete="off"
                placeholder="35.6715, 139.7027" maxLength={60}
                onChange={e => { interacted.current = true; setLocation(e.target.value); }} />
              {location.trim() && !point && <span role="alert" className="error">Use latitude from −90 to 90, then longitude from −180 to 180.</span>}
            </div>
          : <p className="hint">Tap a spot or drag the map to position the pin.</p>}
        <div className={styles.pinActions}>
          {state !== "failed" && <button type="button" className={styles.coordinates}
            onClick={() => {
              if (typing && point) goTo(point, true);
              setTyping(!typing);
            }}>{typing ? "Show map" : point ? coords(point) : "Enter coordinates"}</button>}
          <button type="button" className="btn btn-quiet" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={!point}
            onClick={() => point && onConfirm(point)}>Use pin</button>
        </div>
      </section>
    </dialog>, document.body);
}
