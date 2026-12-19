import { Clock3, MapPin, Moon, StickyNote, Sun, Sunrise, Sunset } from "lucide-react";
import type { Stop } from "@/lib/editor";
import styles from "./editor.module.css";

function TimeIcon({ time }: { time?: string }) {
  if (!time) return <Clock3 size={15} aria-hidden="true" />;
  const hour = Number(time.slice(0, 2));
  const Icon = hour < 5 || hour >= 19 ? Moon : hour < 10 ? Sunrise : hour < 16 ? Sun : Sunset;
  return <Icon size={16} color={Icon === Moon ? "#606884" : "#b35c20"} aria-hidden="true" />;
}

export function StopSummary({ stop }: { stop: Stop }) {
  return (
    <>
      <span className={styles.time}>
        <TimeIcon time={stop.time} />
        {stop.time ?? "Anytime"}
      </span>
      <span className={styles.name}>{stop.name}</span>
      {stop.address && (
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
