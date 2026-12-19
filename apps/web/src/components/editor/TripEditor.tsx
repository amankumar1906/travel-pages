"use client";

import { useCallback, useEffect, useId, useReducer, useRef, useState } from "react";
import {
  formatDay,
  formatRange,
  LIMITS,
  MAX_BODY_BYTES,
  pluralDays,
  type Trip,
} from "@itinerary/schema";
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
import { CalendarDays, Image as ImageIcon } from "lucide-react";
import { Postmark } from "@/components/Postmark";
import { Board } from "./Board";
import { CoverPhoto } from "./CoverPhoto";
import { CoverPicker } from "./CoverPicker";
import { AutoTextarea } from "./AutoTextarea";
import { DaySection, type FocusRequest } from "./DaySection";
import { EditorFrame } from "./EditorFrame";
import { Close } from "./icons";
import styles from "./editor.module.css";

type Props = {
  initialTrip: Trip;
  busy?: boolean;
  /** Called with the full trip after every change. */
  onChange: (trip: Trip) => void;
  /** Shown at the right of the top bar, e.g. the save state. */
  status?: React.ReactNode;
  /** Shown under the top bar, e.g. a save failure. */
  notice?: React.ReactNode;
};

type Undo = {
  day: number;
  index: number;
  stop: Stop;
  // Deletions have no destination.
  movedTo?: number;
};

export function TripEditor({ initialTrip, onChange, status, notice, busy }: Props) {
  const uid = useId();
  const [doc, dispatch] = useReducer(reduce, initialTrip, fromTrip);
  const [picking, setPicking] = useState(false);
  // A legacy trip keeps its day photos. Use the first one until a trip cover is chosen.
  const legacyCover = doc.days.find(day => day.cover !== undefined)?.cover;
  const cover = doc.cover ?? legacyCover ?? "alpine";
  const [openKeys, setOpenKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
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
    document.title = `${doc.title.trim()} · Travel Pages`;
  }, [doc.title]);

  useEffect(() => {
    if (undo?.movedTo === undefined) return;
    const timeout = setTimeout(() => setUndo(null), 8000);
    return () => clearTimeout(timeout);
  }, [undo]);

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
    setUndo(null);
    dispatch(action);
  }

  function selectCover(cover?: string) {
    const action: Action = { type: "cover", cover: cover ?? (legacyCover ? "alpine" : undefined) };
    if (cover?.startsWith("data:")) {
      const bytes = new Blob([JSON.stringify(toTrip(reduce(doc, action)))]).size;
      if (bytes > MAX_BODY_BYTES - 8000) {
        throw new Error("This trip is almost full. Pick a gallery photo instead.");
      }
    }
    edit(action);
    setPicking(false);
    setAnnouncement("Trip cover updated.");
  }

  function drop(key: string, day: number, index: number, keyboard: boolean) {
    const found = findStop(doc, key);
    if (!found || (found.day === day && found.index === index)) {
      setAnnouncement("The stop stayed in place.");
      return;
    }
    dispatch({ type: "drop", key, day, index });
    setUndo({ ...found, movedTo: day });
    if (keyboard) setFocus({ kind: "stop", key, target: "handle" });
    setAnnouncement("Moved " + found.stop.name + " to " + dayLabels[day] + ", position " + (index + 1) + ". Undo is available.");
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
    setUndo(found);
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

  function undoChange() {
    if (!undo) return;
    const { day, index, stop, movedTo } = undo;
    if (movedTo === undefined) dispatch({ type: "restore", day, index, stop });
    else dispatch({ type: "drop", key: stop.key, day, index });
    setUndo(null);
    setFocus({ kind: "stop", key: stop.key, target: "toggle" });
    setAnnouncement("Restored " + stop.name + " to " + dayLabels[day] + ".");
  }

  return (
    <EditorFrame status={status} notice={notice} busy={busy}>
      <header className={styles.cover} data-cover={cover.startsWith("data:") ? "upload" : cover}>
        <CoverPhoto cover={cover} eager sizes="(max-width: 1500px) 93vw, 1400px" />
        {cover === "kiyomizu" && <Postmark className={styles.stamp} />}
        <button type="button" aria-haspopup="dialog" className={styles.change} onClick={() => setPicking(true)}>
          <ImageIcon size={16} /><span>Change cover</span>
        </button>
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
          <p className={styles.meta}><CalendarDays size={17} />{meta}</p>
        </div>
      </header>

      <Board days={doc.days} onDrop={drop} announce={setAnnouncement}>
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
      </Board>
      {picking && (
        <CoverPicker
          selected={cover}
          onClose={() => setPicking(false)}
          onSelect={selectCover}
        />
      )}

      <p className="visually-hidden" role="status">
        {announcement}
      </p>

      {undo && (
        <div className={styles.undo}>
          <span className={styles.undoText}>
            {undo.movedTo === undefined
              ? "Deleted “" + undo.stop.name.trim() + "”"
              : undo.movedTo === undo.day
                ? "Reordered Day " + (undo.day + 1)
                : "Moved to Day " + (undo.movedTo + 1)}
          </span>
          <button type="button" className={styles.undoButton} onClick={undoChange}>
            Undo
          </button>
          <button
            type="button"
            className={styles.undoDismiss}
            aria-label="Dismiss"
            onClick={() => setUndo(null)}
          >
            <Close />
          </button>
        </div>
      )}
    </EditorFrame>
  );
}
