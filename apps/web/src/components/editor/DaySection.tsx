"use client";

import { useContext, useId } from "react";
import { formatDay } from "@itinerary/schema";
import type { DayDoc, StopFields } from "@/lib/editor";
import { DragContext } from "./Board";
import { AddStop } from "./AddStop";
import { type FocusTarget, StopItem } from "./StopItem";
import styles from "./editor.module.css";

export type FocusRequest =
  | { kind: "stop"; key: string; target: FocusTarget }
  | { kind: "add"; day: number };

type Props = {
  day: DayDoc;
  index: number;
  otherDays: ReadonlyArray<{ index: number; label: string }>;
  openKeys: ReadonlySet<string>;
  focus: FocusRequest | null;
  onFocused: () => void;
  onToggle: (key: string) => void;
  onAdd: (fields: StopFields) => void;
  onUpdate: (key: string, patch: Partial<StopFields>) => void;
  onMove: (key: string, by: -1 | 1) => void;
  onMoveToDay: (key: string, day: number) => void;
  onDelete: (key: string) => void;
};

export function DaySection({
  day,
  index,
  otherDays,
  openKeys,
  focus,
  onFocused,
  onToggle,
  onAdd,
  onUpdate,
  onMove,
  onMoveToDay,
  onDelete,
}: Props) {
  const headingId = useId();
  const dayLabel = formatDay(day.date);
  const count = day.stops.length;
  const drag = useContext(DragContext);
  const target = drag?.target?.day === index ? drag.target : null;
  // The drop index excludes the lifted card. Keep its original space while dragging.
  const before = target ? day.stops.filter(stop => stop.key !== drag?.key)[target.index] : null;

  return (
    <li className={styles.day} id={"day-" + (index + 1)} data-column={index} data-target={target ? "" : undefined}>
      <section aria-labelledby={headingId}>
        <header className={styles.dayHeader}>
          <h2 id={headingId} className={styles.dayHeading}>
            <span className={styles.dayNumber}>Day {index + 1}</span>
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
                stop={stop}
                index={stopIndex}
                lifted={drag?.key === stop.key}
                insertBefore={before?.key === stop.key}
                isFirst={stopIndex === 0}
                isLast={stopIndex === count - 1}
                otherDays={otherDays}
                open={openKeys.has(stop.key)}
                focusTarget={
                  focus?.kind === "stop" && focus.key === stop.key ? focus.target : null
                }
                onFocused={onFocused}
                onToggle={() => onToggle(stop.key)}
                onUpdate={(patch) => onUpdate(stop.key, patch)}
                onMove={(by) => onMove(stop.key, by)}
                onMoveToDay={(target) => onMoveToDay(stop.key, target)}
                onDelete={() => onDelete(stop.key)}
              />
            ))}
          </ol>
        )}

        <AddStop
          dayLabel={dayLabel}
          wantsFocus={focus?.kind === "add" && focus.day === index}
          onFocused={onFocused}
          onAdd={onAdd}
        />
      </section>
    </li>
  );
}
