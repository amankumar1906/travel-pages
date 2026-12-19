"use client";

import { useCallback, useEffect, useId, useReducer, useRef, useState } from "react";
import { Wordmark } from "@/components/Wordmark";
import { formatDay, formatRange, pluralDays } from "@/lib/dates";
import {
  type Action,
  findStop,
  fromTrip,
  newKey,
  reduce,
  type Stop,
  type StopFields,
  toTrip,
} from "@/lib/editor";
import { LIMITS, type Trip } from "@/lib/trip";
import { AutoTextarea } from "./AutoTextarea";
import { DaySection, type FocusRequest } from "./DaySection";
import { Close } from "./icons";
import styles from "./editor.module.css";

type Props = {
  initialTrip: Trip;
  /** Called with the full trip after every change. */
  onChange: (trip: Trip) => void;
  /** Shown at the right of the top bar, e.g. the save state. */
  status?: React.ReactNode;
  /** Shown under the top bar, e.g. a save failure. */
  notice?: React.ReactNode;
};

type Deleted = { day: number; index: number; stop: Stop };

export function TripEditor({ initialTrip, onChange, status, notice }: Props) {
  const uid = useId();
  const [doc, dispatch] = useReducer(reduce, initialTrip, fromTrip);
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const [deleted, setDeleted] = useState<Deleted | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [titleDraft, setTitleDraft] = useState<string | null>(null);

  // Report each new version of the document once, however often this renders.
  const reported = useRef(doc);
  useEffect(() => {
    if (reported.current === doc) return;
    reported.current = doc;
    onChange(toTrip(doc));
  }, [doc, onChange]);

  useEffect(() => {
    document.title = `${doc.title.trim()} · Itinerary Docs`;
  }, [doc.title]);

  const clearFocus = useCallback(() => setFocus(null), []);

  const dayLabels = doc.days.map(
    (day, index) => `Day ${index + 1} · ${formatDay(day.date)}`,
  );
  const sortedDates = doc.days.map((day) => day.date).sort();
  const meta = `${pluralDays(doc.days.length)} · ${formatRange(
    sortedDates[0],
    sortedDates[sortedDates.length - 1],
  )}`;

  /** Any edit other than Undo retires the pending Undo. */
  function edit(action: Action) {
    setDeleted(null);
    dispatch(action);
  }

  function toggle(key: string) {
    setOpenKeys((current) => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  }

  function add(day: number, fields: StopFields) {
    edit({ type: "add", day, key: newKey(), fields });
    setAnnouncement(`Added ${fields.name.trim()} to ${dayLabels[day]}.`);
  }

  function move(key: string, by: -1 | 1) {
    const found = findStop(doc, key);
    if (!found) return;
    edit({ type: "move", key, by });
    setFocus({ kind: "stop", key, target: by === -1 ? "up" : "down" });
    const total = doc.days[found.day].stops.length;
    setAnnouncement(
      `Moved ${found.stop.name} ${by === -1 ? "up" : "down"}. Now ${found.index + by + 1} of ${total}.`,
    );
  }

  function moveToDay(key: string, day: number) {
    const found = findStop(doc, key);
    if (!found) return;
    edit({ type: "moveToDay", key, day });
    setFocus({ kind: "stop", key, target: "toggle" });
    setAnnouncement(`Moved ${found.stop.name} to ${dayLabels[day]}.`);
  }

  function remove(key: string) {
    const found = findStop(doc, key);
    if (!found) return;
    dispatch({ type: "delete", key });
    setDeleted(found);
    setOpenKeys((current) => {
      const next = new Set(current);
      next.delete(key);
      return next;
    });
    // Keep focus in the day: the next stop, the one before, or the add button.
    const stops = doc.days[found.day].stops;
    const neighbour = stops[found.index + 1] ?? stops[found.index - 1];
    setFocus(
      neighbour
        ? { kind: "stop", key: neighbour.key, target: "toggle" }
        : { kind: "add", day: found.day },
    );
    setAnnouncement(`Deleted ${found.stop.name}. Undo is available.`);
  }

  function undoDelete() {
    if (!deleted) return;
    dispatch({ type: "restore", ...deleted });
    setDeleted(null);
    setFocus({ kind: "stop", key: deleted.stop.key, target: "toggle" });
    setAnnouncement(`Restored ${deleted.stop.name}.`);
  }

  return (
    <div className={styles.shell}>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <Wordmark />
          {status}
        </div>
        {notice}
      </header>

      <main className={styles.main}>
        <div className={styles.titleBlock}>
          <h1 className="visually-hidden">{doc.title.trim()}</h1>
          <AutoTextarea
            className={styles.title}
            aria-label="Trip title"
            rows={1}
            maxLength={LIMITS.title}
            spellCheck={false}
            value={titleDraft ?? doc.title}
            onChange={(event) => {
              // A title is one line, so pasted line breaks become spaces.
              const value = event.target.value.replace(/\s*\n\s*/g, " ");
              if (!value.trim()) {
                setTitleDraft(value);
                return;
              }
              setTitleDraft(null);
              edit({ type: "title", title: value });
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }}
            onBlur={() => setTitleDraft(null)}
            aria-invalid={titleDraft !== null ? true : undefined}
            aria-describedby={titleDraft !== null ? `${uid}-title-error` : undefined}
          />
          {titleDraft !== null && (
            <p id={`${uid}-title-error`} className="error">
              A trip needs a title. Still saved as “{doc.title.trim()}”.
            </p>
          )}
          <p className={styles.meta}>{meta}</p>
        </div>

        <ol className={styles.days}>
          {doc.days.map((day, index) => (
            <DaySection
              key={index}
              day={day}
              index={index}
              otherDays={dayLabels
                .map((label, other) => ({ index: other, label }))
                .filter((other) => other.index !== index)}
              openKeys={openKeys}
              focus={focus}
              onFocused={clearFocus}
              onToggle={toggle}
              onAdd={(fields) => add(index, fields)}
              onUpdate={(key, patch) => edit({ type: "update", key, patch })}
              onMove={move}
              onMoveToDay={moveToDay}
              onDelete={remove}
            />
          ))}
        </ol>

        <p className="visually-hidden" role="status">
          {announcement}
        </p>

        {deleted && (
          <div className={styles.undo}>
            <span className={styles.undoText}>Deleted “{deleted.stop.name.trim()}”</span>
            <button type="button" className={styles.undoButton} onClick={undoDelete}>
              Undo
            </button>
            <button
              type="button"
              className={styles.undoDismiss}
              aria-label="Dismiss"
              onClick={() => setDeleted(null)}
            >
              <Close />
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
