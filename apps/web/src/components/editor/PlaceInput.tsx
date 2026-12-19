"use client";

import { useEffect, useId, useRef, useState } from "react";
import { LocateFixed, MapPin, Search } from "lucide-react";
import { LIMITS } from "@itinerary/schema";
import type { PlacePoint, PlaceResult, PlaceResults } from "@/lib/places";
import styles from "./location.module.css";

export type Area = { near?: PlacePoint; context?: string };

export async function searchPlaces(query: string, area: Area, signal: AbortSignal): Promise<PlaceResults> {
  const res = await fetch("/api/places", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal,
    body: JSON.stringify({ query, ...area }),
  });
  if (!res.ok) throw new Error("Place search unavailable");
  return res.json();
}

type Props = {
  id: string;
  value: string;
  area: Area;
  pinned?: boolean;
  describedBy?: string;
  onChange: (text: string) => void;
  onPick: (place: PlaceResult) => void;
  onArea: (point: PlacePoint) => void;
};

type Reply = { query: string; data?: PlaceResults };

export function PlaceInput({ id, value, area, pinned, describedBy, onChange, onPick, onArea }: Props) {
  const list = useId();
  const [expanded, setExpanded] = useState(false);
  const [index, setIndex] = useState(-1);
  const [response, setResponse] = useState<Reply>();
  const menu = useRef<HTMLUListElement>(null);
  const query = value.trim();
  const open = expanded && query.length >= 2;
  const result = response?.query === query ? response : undefined;
  const places = result?.data?.results ?? [];
  const center = places.length ? undefined : result?.data?.center;
  const total = places.length + Number(!!center);
  const { context, near } = area;
  const lat = near?.lat, lon = near?.lon;

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const point = lat == null || lon == null ? undefined : { lat, lon };
      try {
        const data = await searchPlaces(query, { context, near: point }, controller.signal);
        if (!controller.signal.aborted) setResponse({ query, data });
      } catch {
        if (!controller.signal.aborted) setResponse({ query });
      }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, open, context, lat, lon]);

  useEffect(() => {
    if (index >= 0) menu.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index]);

  function dismiss() {
    setExpanded(false);
    setIndex(-1);
  }

  function select(i: number) {
    dismiss();
    if (i < places.length) onPick(places[i]);
    else if (center) onArea(center);
  }

  const message = !result ? "Searching…" : !result.data ? "Search unavailable. You can still drop a pin."
    : !total ? "No match. Try adding the city or drop a pin." : "";

  return <div className={styles.search}>
    <Search className={styles.lens} size={16} aria-hidden="true" />
    <input type="text" role="combobox" className="input" name="address" autoComplete="off"
      maxLength={LIMITS.address} id={id} value={value} placeholder="Search places or enter an address"
      aria-expanded={open} aria-autocomplete="list" aria-controls={open ? list : undefined}
      aria-describedby={describedBy} aria-activedescendant={open && index >= 0 ? list + "-" + index : undefined}
      onFocus={() => setExpanded(!pinned)} onClick={() => { if (!pinned) setExpanded(true); }}
      onBlur={dismiss} onChange={e => {
        setIndex(-1);
        if (e.target.value.trim() !== query) setResponse(undefined);
        setExpanded(true);
        onChange(e.target.value);
      }}
      onKeyDown={e => {
        if (e.nativeEvent.isComposing) return;
        if (open && e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          dismiss();
        } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          setExpanded(true);
          if (total) setIndex(e.key === "ArrowDown" ? (index + 1) % total : (index <= 0 ? total - 1 : index - 1));
        } else if (open && e.key === "Enter") {
          e.preventDefault();
          if (index >= 0) select(index);
          else dismiss();
        }
      }} />
    {open && <div className={styles.dropdown} onMouseDown={e => e.preventDefault()}>
      <ul id={list} ref={menu} role="listbox" aria-label="Matching places">
        {places.map((place, i) => (
          <li role="option" key={i} id={list + "-" + i} aria-selected={index === i} onClick={() => select(i)}>
            <MapPin size={17} aria-hidden="true" />
            <span><strong>{place.name}</strong>{place.name !== place.address && <small>{place.address}</small>}</span>
          </li>
        ))}
        {center && <li role="option" id={list + "-" + places.length} aria-selected={index === places.length}
          onClick={() => select(places.length)}>
          <LocateFixed size={17} aria-hidden="true" /><span><strong>Choose a point in this area</strong>
          <small>Place the pin on the map</small></span>
        </li>}
      </ul>
      <div role="status" className={message ? styles.notice : "visually-hidden"}>
        {message || total + (total === 1 ? " suggestion" : " suggestions")}
      </div>
    </div>}
  </div>;
}
