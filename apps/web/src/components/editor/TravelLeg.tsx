"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight, ArrowUpRight, Bike, Bus, CarFront, Footprints, Map as MapIcon, Plane, Plus,
  Route, Ship, Sparkles, TrainFront, Trash2, X, type LucideIcon,
} from "lucide-react";
import { TRAVEL_MODES, travelSchema, type Travel, type TravelMode } from "@itinerary/schema";
import type { Stop } from "@/lib/editor";
import { estimateTravel } from "@/lib/planner";
import modal from "./stop-dialog.module.css";
import styles from "./travel.module.css";

type Props = {
  from: Stop;
  to: Stop;
  suggested?: Travel;
  onSave: (travel?: Travel) => void;
};

const modes: Record<TravelMode, { label: string; icon: LucideIcon; maps?: string }> = {
  walk: { label: "Walk", icon: Footprints, maps: "walking" },
  drive: { label: "Drive", icon: CarFront, maps: "driving" },
  transit: { label: "Transit", icon: Bus, maps: "transit" },
  bike: { label: "Bike", icon: Bike, maps: "bicycling" },
  flight: { label: "Flight", icon: Plane },
  train: { label: "Train", icon: TrainFront, maps: "transit" },
  ferry: { label: "Ferry", icon: Ship, maps: "transit" },
};
const sources = { estimate: "Estimate", route: "Route", manual: "Manual" };

export function directions(from: Stop, to: Stop, mode: TravelMode, via?: Stop) {
  const place = (stop: Stop) => stop.pin
    ? [stop.pin.lat, stop.pin.lon].join(",") : [stop.name, stop.address].filter(Boolean).join(", ");
  const query = new URLSearchParams({ api: "1", origin: place(from), destination: place(to) });
  if (via) query.set("waypoints", place(via));
  const travelmode = modes[mode].maps;
  if (travelmode) query.set("travelmode", travelmode);
  return "https://www.google.com/maps/dir/?" + query;
}

export function travelDuration(minutes: number, estimated = false) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const duration = hours ? hours + "h" + (rest ? " " + rest + "m" : "") : minutes + " min";
  return (estimated ? "~" : "") + duration;
}

function summary(travel: Travel) {
  const { minutes, km } = travel;
  const parts: string[] = [];
  if (minutes !== undefined) parts.push(travelDuration(minutes));
  if (km !== undefined) parts.push((km < 1 && km > 0 ? Math.round(km * 1000) + " m" : Number(km.toFixed(1)) + " km"));
  return parts.join(" · ");
}

export function TravelTime({ travel, review = false }: { travel?: Travel; review?: boolean }) {
  const Icon = travel ? modes[travel.mode].icon : review ? Route : Plus;
  const estimated = travel?.minutes !== undefined && travel.source === "estimate";
  return <>
    <Icon size={15} aria-hidden="true" />
    {review && travel && <span className="visually-hidden">
      {modes[travel.mode].label}{estimated ? " (estimated)" : ""}
    </span>}
    <span className={styles.summary}>
      {travel?.minutes !== undefined ? travelDuration(travel.minutes, estimated)
        : review ? "No time" : travel ? modes[travel.mode].label : "Add travel"}
    </span>
  </>;
}

export function TravelLeg({ from, to, onSave, suggested }: Props) {
  const [editing, setEditing] = useState(false);
  const travel = to.travel ?? suggested;
  const action = to.travel ? "Edit travel" : "Add travel";
  const label = action + " from " + from.name + " to " + to.name;
  const id = useId();
  const description = travel && [modes[travel.mode].label, summary(travel), travel.source && sources[travel.source],
    !to.travel && "Suggested by Azure Maps. Select to save."]
    .filter(Boolean).join(" · ");
  return (
    <>
      <button
        type="button"
        className={styles.connector}
        data-travel=""
        aria-label={label}
        aria-describedby={travel ? id : undefined}
        aria-haspopup="dialog"
        title={description ?? label}
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setEditing(true);
        }}
      >
        <TravelTime travel={travel} />
      </button>
      {travel && <span id={id} hidden>{description}</span>}
      {editing && (
        <TravelDialog from={from} to={to} suggested={suggested} onSave={onSave} onClose={() => setEditing(false)} />
      )}
    </>
  );
}

function TravelDialog({ from, to, suggested, onSave, onClose }: Props & { onClose: () => void }) {
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const original = to.travel ?? suggested;
  const [mode, setMode] = useState<TravelMode>(original?.mode ?? "walk");
  const [minutes, setMinutes] = useState(original?.minutes?.toString() ?? "");
  const [km, setKm] = useState(original?.km?.toString() ?? "");
  // A saved estimate may come from a pasted plan. Only identify this dialog's response as AI.
  const [source, setSource] = useState<Travel["source"] | "ai">(original ? original.source : "manual");
  const [pending, setPending] = useState<"route" | "ai" | null>(null);
  // A map result is for comparison only. Keep it separate from all saved fields.
  const [route, setRoute] = useState<Travel | null>(null);
  const [error, setError] = useState("");
  const canRoute = mode === "walk" || mode === "drive";
  const working = pending !== null;
  const progress = pending === "route" ? "Calculating route…" : "Estimating…";
  const provenance = source === "route" && !to.travel ? "Suggested by Azure Maps"
    : source === "ai" ? "AI estimate" : source ? sources[source] : "Travel details";

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => {
      request.current?.abort();
      element.close();
    };
  }, []);

  function changeMode(value: TravelMode) {
    if (mode === value) return;
    request.current?.abort();
    request.current = null;
    setPending(null);
    setRoute(null);
    setMode(value);
    setMinutes("");
    setKm("");
    setSource("manual");
    setError("");
  }

  async function estimate(provider: "route" | "ai") {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const routing = provider === "route";
    setPending(provider);
    if (routing) setRoute(null);
    setError("");
    try {
      const response = await estimateTravel(from, to, mode, controller.signal, !routing && canRoute ? true : undefined);
      if (controller.signal.aborted) return;
      const result = travelSchema.safeParse(response);
      if (!result.success || result.data.mode !== mode ||
          result.data.source !== (routing ? "route" : "estimate") ||
          (result.data.minutes === undefined && result.data.km === undefined)) {
        throw new Error(routing
          ? "No matching route. Check the stops or enter your own numbers."
          : "No estimate for this mode. Check the stops or enter your own numbers.");
      }
      if (routing) {
        setRoute(result.data);
        return;
      }
      setMinutes(result.data.minutes?.toString() ?? "");
      setKm(result.data.km?.toString() ?? "");
      setSource("ai");
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof Error ? cause.message : "Couldn’t estimate this journey. Enter the details manually.");
      }
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        setPending(null);
      }
    }
  }

  function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working) return;
    const result = travelSchema.safeParse({
      mode,
      ...(minutes !== "" && { minutes: Number(minutes) }),
      ...(km !== "" && { km: Number(km) }),
      ...(source && (minutes || km) && { source: source === "ai" ? "estimate" : source }),
    });
    if (!result.success) {
      setError(result.error.issues[0].message);
      return;
    }
    const leg = result.data;
    if (!to.travel || !original || leg.mode !== original.mode || leg.minutes !== original.minutes ||
        leg.km !== original.km || leg.source !== original.source) {
      onSave(leg);
    }
    onClose();
  }

  return createPortal(
    <dialog data-form=""
      ref={dialog}
      className={modal.dialog}
      aria-labelledby={uid + "-title"}
      aria-describedby={uid + "-places"}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <form className={modal.form} onSubmit={submit}>
        <div className={modal.header}>
          <h2 id={uid + "-title"}>{to.travel ? "Edit travel" : "Add travel"}</h2>
          <button type="button" className={modal.close} aria-label="Close" onClick={onClose}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.places} id={uid + "-places"}>
          <span>{from.name}</span>
          <ArrowRight size={16} aria-hidden="true" />
          <span className="visually-hidden">to</span>
          <span>{to.name}</span>
        </div>

        <div className={styles.modes} role="group" aria-label="Travel mode">
          {TRAVEL_MODES.map((value) => {
            const { label, icon: Icon } = modes[value];
            return (
              <button type="button" key={value} aria-pressed={mode === value} onClick={() => changeMode(value)}>
                <Icon size={19} aria-hidden="true" />{label}
              </button>
            );
          })}
        </div>

        <div className={styles.fields}>
          <label className="field">
            <span className="label">Minutes</span>
            <input className="input" type="number" inputMode="numeric" min={0} step={1}
              placeholder="Optional" disabled={working} value={minutes}
              onChange={(event) => { setMinutes(event.target.value); setSource("manual"); setError(""); }} />
          </label>
          <label className="field">
            <span className="label">Distance (km)</span>
            <input className="input" type="number" inputMode="decimal" min={0} step="any"
              placeholder="Optional" disabled={working} value={km}
              onChange={(event) => { setKm(event.target.value); setSource("manual"); setError(""); }} />
          </label>
        </div>
        <div className={styles.references}>
          <span role="status">{working ? progress : provenance}</span>
          <a href={directions(from, to, mode)} target="_blank" rel="noreferrer">
            <MapIcon size={15} aria-hidden="true" /> Google Maps <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        </div>
        <div className={styles.estimate}>
          <div className={styles.choices}>
            {canRoute && (
              <button type="button" className="btn btn-quiet btn-small" disabled={working}
                onClick={() => estimate("route")} aria-describedby={uid + "-disclosure"}>
                <Route size={15} aria-hidden="true" /> Calculate route
              </button>
            )}
            <button type="button" className="btn btn-quiet btn-small" disabled={working}
              onClick={() => estimate("ai")} aria-describedby={uid + "-disclosure"}>
              <Sparkles size={15} aria-hidden="true" /> Estimate with AI
            </button>
          </div>
          <p id={uid + "-disclosure"}>
            {canRoute ? (
              <>
                <a href="https://azure.microsoft.com/en-us/products/azure-maps/" target="_blank" rel="noreferrer">
                  Microsoft Azure Maps
                </a>{" "}
                uses pins or addresses for a route preview. Azure OpenAI estimates from stop names, addresses and travel mode.
              </>
            ) : (
              "Clicking sends both stop names, addresses and travel mode to Azure OpenAI for a rough estimate without live routing."
            )}
          </p>
          {route && (
            <div className={styles.preview} role="status">
              <strong>Azure Maps route · {summary(route)}</strong>
              <p>This preview won’t be saved. Enter your own travel time above or save just the mode.</p>
            </div>
          )}
        </div>
        {error && <p className="error" role="alert">{error}</p>}

        <div className={modal.actions}>
          {to.travel && (
            <button type="button" className={"btn " + modal.remove} aria-label="Clear travel"
              onClick={() => { onSave(); onClose(); }}>
              <Trash2 size={16} aria-hidden="true" /><span>Clear</span>
            </button>
          )}
          <button type="button" className="btn btn-quiet" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary" disabled={working}>Save</button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
