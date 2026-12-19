"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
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
  type Doc,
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
import { EditorTools } from "./EditorTools";
import { TravelLeg } from "./TravelLeg";
import { timingChecks, type Review } from "@/lib/planner";
import { CircleAlert } from "lucide-react";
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
  before: Doc;
  day: number;
  stop: Stop;
  // Deletions have no destination.
  movedTo?: number;
  added?: boolean;
};

export function TripEditor({ initialTrip, onChange, status, notice, busy }: Props) {
  const uid = useId();
  const [doc, setDoc] = useState(() => fromTrip(initialTrip));
  const [review, setReview] = useState<{ days: Doc["days"]; result: Review } | null>(null);
  // Keep fetched forecasts short-lived even if the tab is left open.
  useEffect(() => {
    if (!review?.result.weather.length) return;
    const timeout = setTimeout(() => setReview(null), 10 * 60_000);
    return () => clearTimeout(timeout);
  }, [review]);
  const [panel, setPanel] = useState<{ key?: string } | null>(null);
  const local = timingChecks(doc);
  const advice = review?.days === doc.days ? review.result : null;
  const findings = [...local, ...(advice?.suggestions ?? [])];
  const flags = new Set(findings.filter(item => item.kind !== "place").map(item => doc.days[item.day].stops[item.stop].key));
  function dispatch(action: Action) {
    setDoc(current => reduce(current, action));
  }
  const [picking, setPicking] = useState(false);
  // A legacy trip keeps its day photos. Use the first one until a trip cover is chosen.
  const legacyCover = doc.days.find(day => day.cover !== undefined)?.cover;
  const cover = doc.cover ?? legacyCover ?? "alpine";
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
    setUndo({ ...found, before: doc, movedTo: day });
    if (keyboard) setFocus({ kind: "stop", key, target: "handle" });
    setAnnouncement("Moved " + found.stop.name + " to " + dayLabels[day] + ", position " + (index + 1) + ". Undo is available.");
  }

  function add(day: number, fields: StopFields) {
    edit({ type: "add", day, key: newKey(), fields });
    setAnnouncement(`Added ${fields.name.trim()} to ${dayLabels[day]}.`);
  }

  function remove(key: string) {
    const found = findStop(doc, key);
    if (!found) return;
    dispatch({ type: "delete", key });
    setUndo({ ...found, before: doc });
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
    const { day, stop } = undo;
    setDoc(undo.before);
    setUndo(null);
    if (undo.added) {
      setAnnouncement("Removed " + stop.name + ".");
      setFocus({ kind: "add", day });
      return;
    }
    setFocus({ kind: "stop", key: stop.key, target: "toggle" });
    setAnnouncement("Restored " + stop.name + " to " + dayLabels[day] + ".");
  }

  return (
    <EditorFrame status={
      <EditorTools
        doc={doc}
        busy={busy}
        findings={findings}
        review={advice}
        panel={panel}
        setPanel={setPanel}
        onReview={result => setReview({ days: doc.days, result })}
        onAdd={issue => {
          const stop = { name: issue.name, address: issue.address, key: newKey() };
          const day = issue.day;
          setUndo({ before: doc, stop, day, added: true, movedTo: day });
          dispatch({ type: "add", day, key: stop.key, fields: { name: stop.name, address: stop.address, time: "", notes: "" } });
          setAnnouncement("Added " + issue.name + " to Day " + (day + 1) + ". Undo is available.");
          setFocus({ kind: "stop", key: stop.key, target: "handle" });
          setPanel(null);
        }}
        onApply={(issue, next) => {
          const stop = doc.days[issue.day].stops[issue.stop];
          setUndo({ day: issue.day, stop, before: doc, movedTo: issue.day });
          setDoc(next);
          setAnnouncement("Reordered Day " + (issue.day + 1) + ". Undo is available.");
          setFocus({ kind: "stop", key: stop.key, target: "handle" });
          setPanel(null);
        }}
      >{status}</EditorTools>
    } notice={notice} busy={busy}>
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
            renderExtras={(stop, next) => (
              <>
                {flags.has(stop.key) && (
                  <button type="button" className={styles.flag} aria-haspopup="dialog"
                    aria-label={"Review " + stop.name} title="See trip feedback"
                    onClick={() => setPanel({ key: stop.key })}>
                    <CircleAlert size={17} />
                  </button>
                )}
                {next && <TravelLeg from={stop} to={next}
                  onSave={travel => edit({ type: "travel", key: next.key, travel })} />}
              </>
            )}
            focus={focus}
            onFocused={clearFocus}
            onAdd={(fields) => add(index, fields)}
            onUpdate={(key, patch) => edit({ type: "update", key, patch })}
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
            {undo.added ? "Added “" + undo.stop.name + "”" : undo.movedTo === undefined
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
