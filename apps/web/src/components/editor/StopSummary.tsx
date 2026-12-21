import { Clock3, MapPin, Moon, StickyNote, Sun, Sunrise, Sunset } from "lucide-react";
import type { Stop } from "@itinerary/shared/editor";
import styles from "./editor.module.css";

const normalize = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** A venue repeated with a city suffix adds little to the board. Preserve
 * directions and numbered addresses even when they start with the venue. */
export function showAddress(name: string, address: string) {
  const [venue, ...rest] = address.split(/[,，]/u);
  if (!normalize(name) || normalize(venue) !== normalize(name)) return true;
  return rest.some(part => /\d|\b(?:street|road|avenue|entrance|gate|floor|level|exit|building|terminal)\b/i.test(part));
}

function TimeIcon({ time }: { time?: string }) {
  if (!time) return <Clock3 size={15} aria-hidden="true" />;
  const hour = Number(time.slice(0, 2));
  const Icon = hour < 5 || hour >= 19 ? Moon : hour < 10 ? Sunrise : hour < 16 ? Sun : Sunset;
  return <Icon size={16} color={Icon === Moon ? "#606884" : "#b35c20"} aria-hidden="true" />;
}

export function StopSummary({ stop }: { stop: Stop }) {
  return (
    <>
      <span className={styles.time} data-unscheduled={!stop.time ? "" : undefined}>
        <TimeIcon time={stop.time} />
        {stop.time ?? "Anytime"}
      </span>
      <span className={styles.name}>{stop.name}</span>
      {stop.address && showAddress(stop.name, stop.address) && (
        <span className={styles.address}><MapPin size={14} aria-hidden="true" />{stop.address}</span>
      )}
      {stop.notes && (
        <span className={styles.hasNotes} data-notes="">
          <StickyNote size={14} aria-hidden="true" />
          <span className="visually-hidden">Notes</span>
        </span>
      )}
    </>
  );
}
