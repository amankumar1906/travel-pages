"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowUpRight, Bike, Bus, CarFront, Footprints, Moon, Pause, Plane, Play,
  RotateCcw, Ship, SkipBack, SkipForward, TrainFront, X,
} from "lucide-react";
import { formatDay } from "@itinerary/schema";
import type { Doc } from "@/lib/editor";
import type { PlayRequest, PlayTrip as MappedTrip } from "@/lib/play-trip";
import { buildFilm, clamp, frameAt, smooth, type Film, type Place } from "@/lib/trip-film";
import type { startMap } from "@/lib/trip-map";
import { CoverPhoto } from "./CoverPhoto";
import styles from "./play.module.css";
import "maplibre-gl/dist/maplibre-gl.css";

type Props = { doc: Doc; cover: string; bounds: DOMRect; onExit: (key?: string) => void };
type MapModule = typeof import("@/lib/trip-map");
const speeds = [1, 1.5, 2, .5];
const modes = {
  walk: ["Walk", Footprints], drive: ["Drive", CarFront], bike: ["Bike", Bike],
  transit: ["Transit", Bus], flight: ["Flight", Plane], train: ["Train", TrainFront], ferry: ["Ferry", Ship],
} as const;
const elapsed = (ms: number) => Math.floor(ms / 60000) + ":" +
  String(Math.floor(ms / 1000) % 60).padStart(2, "0");

async function itinerary(doc: Doc, signal: AbortSignal) {
  const request: PlayRequest = {
    days: doc.days.map(day => ({
      overnight: day.overnight,
      stops: day.stops.map(({ name, address, travel }) =>
        ({ name, address: address || undefined, mode: travel?.mode })),
    })),
  };
  const response = await fetch("/api/play-trip", {
    method: "POST", signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => null);
    throw new Error(problem?.error ?? "The map is unavailable right now.");
  }
  const data: MappedTrip = await response.json();
  return buildFilm(doc, data);
}

/** Keep playback private to this tab and anchored to the version opened.
 * The editor defers incoming snapshots while the native dialog is open. */
export default function PlayTrip({ doc, cover, bounds, onExit }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [ready, setReady] = useState<{ film: Film; library: MapModule | null }>();
  const [reduced] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.focus({ preventScroll: true });
    if (!reduced) {
      const clipPath = "inset(" + [bounds.top, innerWidth - bounds.right, innerHeight - bounds.bottom,
        bounds.left].map(x => x + "px").join(" ") + " round 20px)";
      node.animate([{ clipPath }, { clipPath: "inset(0 round 0px)" }],
        { duration: 640, easing: "cubic-bezier(.22,.82,.21,1)" });
    }
    return () => node.close();
  }, [bounds, reduced]);

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(23_000)]);
    Promise.all([itinerary(doc, signal), import("@/lib/trip-map").catch(() => null)]).then(
      ([film, library]) => { if (!controller.signal.aborted) setReady({ film, library }); },
      reason => {
        if (!controller.signal.aborted) setError(reason instanceof Error && reason.name === "Error"
          ? reason.message : "We couldn’t load your route. Check your connection and try again.");
      },
    );
    return () => controller.abort();
  }, [attempt, doc]);

  return (
    <dialog aria-label="Play trip" data-form="" ref={dialog} className={styles.player}
      onCancel={event => { event.preventDefault(); onExit(); }}>
      <div className={styles.backdrop}>
        <CoverPhoto cover={cover} eager sizes="100vw" />
      </div>
      {ready ? <Playback {...ready} doc={doc} reduced={reduced} onExit={onExit} /> :
        <div className={styles.intro} role="status">
          <p className={styles.eyebrow}>Travel Pages</p>
          <h2>{doc.title}</h2>
          {error ? <>
            <p>{error}</p>
            <button type="button" className={styles.retry} onClick={() => {
              setError("");
              setAttempt(n => n + 1);
            }}>Try again</button>
          </> : <>
            <span className={styles.loading} />
            <p>Tracing your trip…</p>
          </>}
        </div>}
      <button type="button" className={styles.close} aria-label="Close trip" title="Close trip (Esc)"
        onClick={() => onExit()}><X size={21} /></button>
    </dialog>
  );
}

type PlaybackProps = Pick<Props, "doc" | "onExit"> & { film: Film; library: MapModule | null; reduced: boolean };

function Playback({ doc, onExit, film, library, reduced }: PlaybackProps) {
  const host = useRef<HTMLDivElement>(null);
  const ink = useRef<HTMLCanvasElement>(null);
  const credits = useRef<HTMLSpanElement>(null);
  const vehicle = useRef<HTMLSpanElement>(null);
  const slider = useRef<HTMLInputElement>(null);
  const counter = useRef<HTMLSpanElement>(null);
  const heading = useRef<HTMLDivElement>(null);
  const sunrise = useRef<SVGGElement>(null);
  const map = useRef<ReturnType<typeof startMap> | null>(null);
  const time = useRef(reduced ? film.chapters[0].arrival : 0);
  const [scene, setScene] = useState(() => frameAt(film, reduced ? film.chapters[0].arrival : 0).scene);
  const [speed, setSpeed] = useState(0);
  const [paused, setPaused] = useState(reduced);
  const [ended, setEnded] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "fallback">(
    library && film.places.some(p => p.point) ? "loading" : "fallback");
  const { kind, place } = scene;
  const { stop, day } = place;
  const chapter = kind === "chapter";
  const intro = kind === "intro";
  const outro = kind === "outro";
  const showing = status !== "loading";
  const moving = kind === "move";
  const activeDay = useRef<HTMLButtonElement>(null);

  const showHeading = useCallback(({ scene, progress }: ReturnType<typeof frameAt>) => {
    if (!heading.current || scene.kind === "outro") return;
    const fade = scene.kind === "intro" ? .52 : .69;
    heading.current.style.opacity = String(clamp(1 - (progress - fade) / .22));
    if (sunrise.current) {
      const f = smooth((progress - .08) / .57);
      sunrise.current.setAttribute("transform", "translate(0 " + (18 - 29 * f) + ")");
    }
  }, []);

  // A paused seek may mount a fresh chapter title with no next animation frame.
  useLayoutEffect(() => {
    showHeading(frameAt(film, time.current));
  }, [film, scene, showing, showHeading]);

  const present = useCallback((ms: number) => {
    const at = time.current = clamp(ms, 0, film.duration);
    const frame = frameAt(film, at);
    setScene(frame.scene);
    if (slider.current && counter.current) {
      slider.current.value = String(at);
      slider.current.style.setProperty("--filled", (100 * at / film.duration) + "%");
      const label = elapsed(at);
      if (counter.current.textContent !== label) counter.current.textContent = label;
      showHeading(frame);
    }
    map.current?.present(frame);
    setEnded(at >= film.duration);
    if (at >= film.duration) setPaused(true);
  }, [film, showHeading]);

  useEffect(() => {
    if (!library || !film.places.some(p => p.point)) {
      present(time.current);
      return;
    }
    let disposed = false;
    function settle(status: "ready" | "fallback") {
      window.clearTimeout(timeout);
      if (!disposed) setStatus(status);
    }
    const failed = () => settle("fallback");
    const ready = () => settle("ready");
    // If a slow tile finally arrives, we can still crossfade into the map.
    const timeout = window.setTimeout(failed, 3200);
    try {
      map.current = library.startMap({
        container: host.current!, credits: credits.current!, ink: ink.current!, vehicle: vehicle.current!,
      }, film, frameAt(film, time.current), () => setPaused(true), ready, failed);
      present(time.current);
    } catch {
      window.clearTimeout(timeout);
      Promise.resolve().then(failed);
    }
    return () => {
      disposed = true;
      window.clearTimeout(timeout);
      map.current?.destroy();
      map.current = null;
    };
  }, [library, film, present]);

  useEffect(() => {
    const pauseOnHide = () => { if (document.hidden) setPaused(true); };
    document.addEventListener("visibilitychange", pauseOnHide);
    return () => document.removeEventListener("visibilitychange", pauseOnHide);
  }, []);

  useEffect(() => {
    if (!showing || paused) return;
    let handle: number, last = performance.now();
    const tick = (now: number) => {
      if (map.current?.returning()) {
        last = now;
        handle = requestAnimationFrame(tick);
        return;
      }
      const next = time.current + Math.max(0, Math.min(now - last, 120)) * speeds[speed];
      last = now;
      present(next);
      if (next < film.duration) handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [paused, showing, speed, film, present]);

  useEffect(() => {
    activeDay.current?.scrollIntoView({ inline: "nearest", block: "nearest" });
  }, [day]);

  function toggle() {
    if (ended) present(reduced ? film.chapters[0].arrival : 0);
    setPaused(p => !p);
  }
  function skip(direction: -1 | 1) {
    const stops = film.places;
    const next = direction > 0 ? stops.find(p => p.arrival > time.current + 100)
      : stops.slice().reverse().find(p => p.arrival < time.current - 500);
    present(next?.arrival ?? (direction === 1 ? film.duration : 0));
  }
  // The dialog owns initial focus. Keep native space activation on controls.
  useEffect(() => {
    const dialog = host.current!.closest("dialog")!;
    const keyboard = (event: globalThis.KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.code === "Space" && event.target === dialog) {
        event.preventDefault();
        toggle();
      } else if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        skip(event.key === "ArrowRight" ? 1 : -1);
      }
    };
    dialog.addEventListener("keydown", keyboard);
    return () => dialog.removeEventListener("keydown", keyboard);
  });

  function seekKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      present(time.current + (e.key === "ArrowRight" ? 1000 : -1000));
    }
  }

  const title = intro || outro || !showing;
  const Vehicle = place.leg?.mode && modes[place.leg.mode][1];
  const unavailable = !place.point && !title && !chapter;
  const action = ended ? "Replay" : paused ? "Play" : "Pause";
  const days = film.chapters.length;
  const count = film.places.filter(p => !p.stay).length;
  const overnight = moving && place.overnightTravel;
  const announcement = overnight ? "Overnight " + place.leg?.mode + " to " + stop.name :
    (place.stay ? "Night " : "Day ") + (day + 1) + ", " + stop.name;
  return <>
    <div className={styles.surface} data-visible={status === "ready" && !unavailable}>
      <div ref={host} className={styles.map} />
      <canvas aria-hidden="true" className={styles.ink} ref={ink} />
      <span aria-hidden="true" ref={vehicle} className={styles.vehicle}>
        {moving && Vehicle && <Vehicle size={18} strokeWidth={2.4} />}
      </span>
    </div>
    <div className={styles.vignette} data-dark={title || chapter} />
    <div className={styles.badge}>
      <svg viewBox="0 0 38 34" width="24" height="22" fill="currentColor" aria-hidden="true">
        <path d="M1 7L11 2v25L1 32zM14 2l10 5v25l-10-5zM27 7l10-5v25l-10 5z" />
      </svg>
      <span>{title ? "Travel Pages" : doc.title}</span>
    </div>
    {(title || chapter) &&
      <div key={scene.start} className={styles.title} data-end={outro} ref={heading}>
        {chapter && <svg className={styles.sunrise} viewBox="0 0 80 51" aria-hidden="true"
          stroke="currentColor" fill="none" strokeWidth="2" strokeLinecap="round">
          <svg width="80" height="38" overflow="hidden">
            <g ref={sunrise} transform="translate(0 18)">
              <circle cx="40" cy="38" r="15" fill="#ffe6a3" stroke="none" />
              {Array.from({ length: 12 }, (_, i) =>
                <path key={i} d="M40 12v5" transform={"rotate(" + 30 * i + " 40 38)"} />)}
            </g>
          </svg>
          <path d="M9 38h62M22 44h36M33 50h14" />
        </svg>}
        <p className={styles.eyebrow}>{chapter ? formatDay(doc.days[day].date) :
          days + (days === 1 ? " day" : " days") + "  ·  " + count + (count === 1 ? " place" : " places")}</p>
        <h2>{chapter ? "Day " + (day + 1) : doc.title}</h2>
      </div>}
    {!title && !chapter && <StopCard key={scene.start} place={place} date={doc.days[day].date}
      moving={moving} onSelect={() => onExit(overnight ? "overnight-" + (day - 1) : stop.key)} />}
    {status === "fallback" && <span className={styles.missing}>
      {film.places.some(p => p.point) ? "Map unavailable · Showing stops" : "No map matches · Showing stops"}
    </span>}
    <span className="visually-hidden" role="status" aria-live="polite">
      {ended ? "Trip complete" : intro ? doc.title : chapter ? "Day " + (day + 1) : announcement}
    </span>
    <div className={styles.transport}>
      <div className={styles.buttons}>
        <button aria-label="Previous stop" title="Previous stop" onClick={() => skip(-1)}><SkipBack size={17} fill="currentColor" /></button>
        <button className={styles.play} aria-label={action} title={action} onClick={toggle}>
          {ended ? <RotateCcw size={21} /> : paused ? <Play size={20} fill="currentColor" /> : <Pause size={20} fill="currentColor" />}
        </button>
        <button aria-label="Next stop" title="Next stop" onClick={() => skip(1)}><SkipForward size={17} fill="currentColor" /></button>
      </div>
      <div className={styles.progress}>
        <div className={styles.days} aria-label="Trip days">
          {film.chapters.map(p => <button key={p.day} aria-label={"Day " + (p.day + 1)}
            ref={p.day === day ? activeDay : undefined} aria-current={p.day === day ? "step" : undefined}
            onClick={() => present(p.arrival)}>Day {p.day + 1}</button>)}
        </div>
        <input type="range" aria-label="Trip progress" min={0} max={film.duration} step={1}
          defaultValue={reduced ? film.chapters[0].arrival : 0} ref={slider}
          aria-valuetext={announcement}
          onKeyDown={seekKey} onChange={e => present(e.target.valueAsNumber)} />
      </div>
      <div className={styles.duration}><span ref={counter}>0:00</span> / {elapsed(film.duration)}</div>
      <button className={styles.speed} aria-label={"Playback speed, " + speeds[speed] + "×"} title="Playback speed"
        onClick={() => setSpeed(s => (s + 1) % speeds.length)}>{speeds[speed]}×</button>
    </div>
    <div className={styles.credit}>
      <span ref={credits} />
      {film.places.some(p => p.point && p.point[0] > 135.5 && p.point[0] < 136 && p.point[1] > 34.8 && p.point[1] < 35.3)
        && <> · <a href="/data/kyoto.txt" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a></>}
    </div>
  </>;
}

function StopCard({ place, date, moving, onSelect }: {
  place: Place; date: string; moving: boolean; onSelect: () => void;
}) {
  const { stop, leg, day } = place;
  const [label, Icon] = modes[leg?.mode ?? "walk"];
  const distance = leg && (place.stay || place.fromStay || place.overnightTravel)
    ? " · " + (leg.length < 1000 ? Math.round(leg.length) + " m" : Number((leg.length / 1000).toFixed(1)) + " km")
    : "";
  return <button type="button" className={styles.card} data-night={place.stay && !moving || place.overnightTravel && moving}
    title="Show on itinerary" onClick={onSelect}>
    <span className={styles.detail}>
      {moving && leg ? <>
        <Icon size={16} />{place.overnightTravel ? "Overnight " + label.toLowerCase()
          : leg.mode ? (!place.explicitMode && !leg.illustration ? "Suggested " + label.toLowerCase() : label) : "Connection"}
        {leg.illustration ? " · Illustrative" : stop.travel?.minutes ? " · " + stop.travel.minutes + " min" : distance} →
      </> : place.stay ? <><Moon size={16} /> Night {day + 1} <span>·</span> {formatDay(date)}</>
        : <>Day {day + 1} <span>·</span> {formatDay(date)} {stop.time && <><span>·</span> {stop.time}</>}</>}
    </span>
    <span className={styles.place}>{stop.name}<ArrowUpRight size={19} /></span>
    {(stop.address || !place.point) && <span className={styles.address}>
      {!place.point ? "Location unavailable" + (stop.address ? " · " : "") : ""}{stop.address}
    </span>}
    <span className="visually-hidden">Show on board</span>
  </button>;
}
