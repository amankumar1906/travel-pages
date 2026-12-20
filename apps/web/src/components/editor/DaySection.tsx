"use client";

import { useContext, useId } from "react";
import { formatDay } from "@itinerary/schema";
import type { DayDoc, Stop, StopFields } from "@/lib/editor";
import { DragContext } from "./Board";
import { AddStop } from "./AddStop";
import { DayStops } from "./LocationField";
import { type FocusTarget, StopItem } from "./StopItem";
import styles from "./editor.module.css";

export type FocusRequest =
  | { kind: "stop"; key: string; target: FocusTarget }
  | { kind: "add"; day: number };

type Props = {
  day: DayDoc;
  highlight?: string;
  index: number;
  overnight?: React.ReactNode;
  renderExtras: (stop: Stop, next?: Stop) => React.ReactNode;
  focus: FocusRequest | null;
  onFocused: () => void;
  onAdd: (fields: StopFields) => void;
  onUpdate: (key: string, patch: Partial<StopFields>) => void;
  onDelete: (key: string) => void;
  onAsk: (key: string, prompt: string) => void;
};

export function DaySection({
  day,
  index,
  overnight,
  highlight,
  renderExtras,
  focus,
  onFocused,
  onAdd,
  onUpdate,
  onDelete,
  onAsk,
}: Props) {
  const headingId = useId();
  const dayLabel = formatDay(day.date);
  const count = day.stops.length;
  const drag = useContext(DragContext);
  const target = drag?.target?.day === index ? drag.target : null;
  // The drop index excludes the lifted card. Keep its original space while dragging.
  const before = target ? day.stops.filter(stop => stop.key !== drag?.key)[target.index] : null;

  return (
    <li className={styles.day} id={"day-" + (index + 1)} data-column={index} data-live={"day-" + index} data-target={target ? "" : undefined}>
      <DayStops value={day.stops}>
        <section aria-labelledby={headingId}>
          <header className={styles.dayHeader}>
            <button type="button" data-focus-day={index} aria-label={"Zoom to Day " + (index + 1)}
              className={styles.focusDay} title={"Zoom to Day " + (index + 1)} />
            <h2 id={headingId} className={styles.dayHeading}>
              <span className={styles.dayNumber}><span>Day </span>{index + 1}</span>
              <time className={styles.dayTitle} dateTime={day.date}>
                {dayLabel}
              </time>
            </h2>
            {count > 0 && (
              <span className={styles.dayCount}>
                {count === 1 ? "1 stop" : `${count} stops`}
              </span>
            )}
          </header>

          {count === 0 ? (
            <p className={styles.empty}>{target ? "Drop here" : "Nothing planned yet."}</p>
          ) : (
            <ol className={styles.stops} data-append={target && !before ? "" : undefined}>
              {day.stops.map((stop, stopIndex) => (
                <StopItem
                  key={stop.key}
                  anchor={"stop-" + index + "-" + stopIndex}
                  stop={stop}
                  index={stopIndex}
                  changed={highlight === stop.key}
                  lifted={drag?.key === stop.key}
                  insertBefore={before?.key === stop.key}
                  indicator={!drag && renderExtras(stop, day.stops[stopIndex + 1])}
                  focusTarget={
                    focus?.kind === "stop" && focus.key === stop.key ? focus.target : null
                  }
                  onFocused={onFocused}
                  onUpdate={(patch) => onUpdate(stop.key, patch)}
                  onDelete={() => onDelete(stop.key)}
                  onAsk={onAsk}
                />
              ))}
            </ol>
          )}

          {overnight}
          <AddStop
            dayLabel={dayLabel} anchor={"day-" + index}
            wantsFocus={focus?.kind === "add" && focus.day === index}
            onFocused={onFocused}
            onAdd={onAdd}
          />
        </section>
      </DayStops>
    </li>
  );
}
