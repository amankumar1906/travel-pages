"use client";

import { createContext, useContext, useId, useState, type RefObject } from "react";
import { MapPin, MapPinCheck, X } from "lucide-react";
import type { Pin } from "@itinerary/schema";
import type { Stop } from "@/lib/editor";
import type { PlacePoint } from "@/lib/places";
import { PlaceInput, type Area } from "./PlaceInput";
import { PinDialog } from "./PinDialog";
import styles from "./location.module.css";

export const DayStops = createContext<readonly Stop[]>([]);

// A nearby stop biases search and the initial map view. It is never a pin
// for this stop, and we don't need the user's current location.
function nearby(stops: readonly Stop[], stop?: Stop): Area {
  const index = stop ? stops.indexOf(stop) : stops.length;
  const candidates = stops.filter(s => s.key !== stop?.key && (s.address || s.pin));
  const rank = (s: Stop) => Math.abs(stops.indexOf(s) - index);
  candidates.sort((a, b) => rank(a) - rank(b));
  const pin = candidates.find(s => s.pin)?.pin;
  return {
    context: candidates.find(s => s.address)?.address,
    near: pin && { lat: pin.lat, lon: pin.lon },
  };
}

type Props = {
  name: RefObject<HTMLInputElement | null>;
  onName: (name: string) => void;
  stop?: Stop;
  address: string;
  pin?: Pin;
  onChange: (text: string, pin?: Pin) => void;
};

export function LocationField({ name, onName, stop, address, pin, onChange }: Props) {
  const uid = useId();
  const area = nearby(useContext(DayStops), stop);
  const [picker, setPicker] = useState<{ center?: PlacePoint; query: string }>();
  const [edited, setEdited] = useState(false);
  const unpinned = !pin && (!!address.trim() || edited);
  const open = (center?: PlacePoint) => setPicker({ center, query: address.trim() || name.current?.value.trim() || "" });
  return <div className="field">
    <div className={styles.label}>
      <label className="label" htmlFor={uid}>Address <span className="optional">(optional)</span></label>
      <button type="button" aria-haspopup="dialog" onClick={() => open()}>
        {pin ? <MapPinCheck size={16} /> : <MapPin size={15} />}
        {pin ? "View pin" : "Drop a pin"}
      </button>
    </div>
    <PlaceInput id={uid} value={address} area={area} pinned={!!pin}
      describedBy={unpinned || pin ? uid + "-info" : undefined}
      onChange={text => { setEdited(true); onChange(text); }}
      onPick={place => {
        if (name.current && !name.current.value.trim()) onName(place.name);
        onChange(place.address, { lat: place.lat, lon: place.lon, source: "search" });
      }}
      onArea={open} />
    {(unpinned || pin) && <div className={styles.hint} id={uid + "-info"} aria-live="polite">
      {pin ? <>
        <span>{pin.source === "auto" ? "Matched on map" : "Pinned on map"}</span>
        <button type="button" aria-label="Remove pin" onClick={() => { setEdited(true); onChange(address); }}>
          <X size={13} /> Remove
        </button>
      </> : "No pin yet. You can still save this stop."}
    </div>}
    {picker && <PinDialog pin={pin} area={area} center={picker.center}
      query={picker.query}
      onClose={() => setPicker(undefined)}
      onConfirm={point => {
        onChange(address, { ...point, source: "manual" });
        setPicker(undefined);
      }} />}
  </div>;
}
