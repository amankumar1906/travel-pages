"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  formatDay,
  formatRange,
  LIMITS,
  MAX_BODY_BYTES,
  pluralDays,
  type Overnight,
  type Trip,
  type Thread,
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
import { CalendarDays, Image as ImageIcon, Play } from "lucide-react";
import dynamic from "next/dynamic";
import { ExportPdf } from "./ExportPdf";
import { TravelLeg } from "./TravelLeg";
import { useMissingRoutes } from "./useMissingRoutes";
import { OvernightPlan } from "./OvernightPlan";
import type { SharedPlan } from "./useAutosave";
import { useDiscussion } from "./useDiscussion";
import { ReviewButton, ConversationDock } from "./ReviewDock";
import { CircleAlert } from "lucide-react";
import { Board } from "./Board";
import { CoverPhoto } from "./CoverPhoto";
import { CoverPicker } from "./CoverPicker";
import { TripMenu, type SavedTripControls } from "./TripMenu";
import { AutoTextarea } from "./AutoTextarea";
import { DaySection, type FocusRequest } from "./DaySection";
import { EditorFrame } from "./EditorFrame";
import { Close } from "./icons";
import styles from "./editor.module.css";

const PlayTrip = dynamic(() => import("./PlayTrip"), { ssr: false });

type Props = {
  initialTrip: Trip;
  savedTrip?: SavedTripControls;
  remoteTitle?: string;
  shared?: SharedPlan;
  onThreadChange?: (thread: Thread) => void;
  busy?: boolean;
  /** Called with the full trip after every change. */
  onChange: (trip: Trip) => void;
  /** Shown at the right of the top bar, e.g. the save state. */
  status?: React.ReactNode;
  tripChat?: React.ReactNode;
  /** Shown under the top bar, e.g. a save failure. */
  notice?: React.ReactNode;
};

type Undo = {
  before: Doc;
  day: number;
  stop: Stop;
  // Deletions have no destination.
  movedTo?: number;
};

export function TripEditor({ initialTrip, savedTrip, remoteTitle, onChange, status, tripChat, notice, busy, shared, onThreadChange }: Props) {
  const uid = useId();
  const [doc, setDoc] = useState(() => fromTrip(initialTrip));
  const previewRoute = useMissingRoutes(doc, !!shared?.initial?.turns.some(turn => turn.outcome === "applied"));
  const [highlight, setHighlight] = useState<string>();
  function dispatch(action: Action) {
    discussion.edited(action.type !== "title" && action.type !== "cover");
    setDoc(current => reduce(current, action));
  }
  const [playback, setPlayback] = useState<{ doc: Doc; bounds: DOMRect }>();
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
  const discussion = useDiscussion(doc, shared, (next, key) => {
    // A combined review/document write already persisted this exact snapshot.
    if (shared) reported.current = next;
    setDoc(next);
    setUndo(null);
    setHighlight(key);
    if (key) setAnnouncement("Itinerary updated.");
  });
  const flags = new Set(discussion.findings.filter(item => item.kind !== "place")
    .map(item => doc.days[item.day].stops[item.stop].key));
  useEffect(() => {
    onThreadChange?.(discussion.thread);
  }, [discussion.thread, onThreadChange]);
  useEffect(() => {
    if (!highlight) return;
    const row = document.querySelector<HTMLElement>("[data-changed]");
    if (!document.querySelector("dialog:modal")) {
      if (row?.hasAttribute("data-overnight")) row.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest", inline: "nearest" });
    }
    const timer = setTimeout(() => setHighlight(undefined), 2600);
    return () => clearTimeout(timer);
  }, [highlight]);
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

  const clearFocus = useCallback(() => setFocus(null), [setFocus]);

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

  function saveOvernight(day: number, overnight?: Overnight, through = day) {
    edit({ type: "overnight", day, overnight, through });
    if (!overnight) setAnnouncement(`Overnight plan removed for Night ${day + 1}.`);
    else if (through > day) setAnnouncement(`Stay saved for ${through - day + 1} nights.`);
    else setAnnouncement(`Night ${day + 1} updated.`);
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
    discussion.edited(true);
    setDoc(undo.before);
    setUndo(null);
    setFocus({ kind: "stop", key: stop.key, target: "toggle" });
    setAnnouncement("Restored " + stop.name + " to " + dayLabels[day] + ".");
  }

  return (
    <EditorFrame status={
      <div className={styles.headerActions}>
        {status}
        <ReviewButton chat={discussion} busy={busy} />
        {tripChat}
      </div>
    } notice={notice} busy={busy || discussion.task === "save" || discussion.task === "refresh"}>
      <header className={styles.cover} data-live="cover" data-cover={cover.startsWith("data:") ? "upload" : cover}>
        <CoverPhoto cover={cover} eager sizes="(max-width: 1500px) 93vw, 1400px" />
        <div className={styles.coverActions}>
          {doc.days.some(day => day.stops.length > 0) && (
            <button type="button" aria-haspopup="dialog" className={styles.launchTrip}
              onClick={event => {
                // WebKit doesn't focus a tapped button. Give the dialog a return target.
                event.currentTarget.focus({ preventScroll: true });
                setPlayback({ doc, bounds: event.currentTarget.closest("header")!.getBoundingClientRect() });
              }}>
              <Play size={14} fill="currentColor" /> Play trip
            </button>
          )}
          {savedTrip ? (
            <TripMenu {...savedTrip} title={doc.title.trim()} disabled={savedTrip.disabled || !!busy || !!discussion.task}
              onChangeCover={() => setPicking(true)} />
          ) : (
            <button type="button" aria-haspopup="dialog" className={styles.change} onClick={() => setPicking(true)}
              aria-label="Change cover" title="Change cover">
              <ImageIcon size={17} />
            </button>
          )}
        </div>
        <div className={styles.titleBlock}>
          <h1 className="visually-hidden">{doc.title.trim()}</h1>
          <AutoTextarea
            className={styles.title}
            aria-label="Trip title" data-live="title"
            rows={1}
            maxLength={LIMITS.title}
            spellCheck={false}
            value={titleDraft ?? remoteTitle ?? doc.title}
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

      <Board days={doc.days} onDrop={drop} announce={setAnnouncement} exportAction={<ExportPdf doc={doc} busy={busy} />}>
        {doc.days.map((day, index) => (
          <DaySection
            key={index}
            day={day}
            index={index}
            highlight={highlight}
            overnight={index < doc.days.length - 1 && (
              <OvernightPlan days={doc.days} index={index} highlight={highlight}
                onSave={(overnight, through) => saveOvernight(index, overnight, through)} />
            )}
            renderExtras={(stop, next) => (
              <>
                {flags.has(stop.key) && (
                  <button type="button" className={styles.flag} data-flag="" aria-haspopup="dialog"
                    aria-label={"Review " + stop.name} title="See trip feedback"
                    onClick={() => void discussion.open("review", stop.key)}>
                    <CircleAlert size={17} />
                  </button>
                )}
                {next && <TravelLeg from={stop} to={next} suggested={previewRoute(stop, next)}
                  onSave={travel => edit({ type: "travel", key: next.key, travel })} />}
              </>
            )}
            focus={focus}
            onFocused={clearFocus}
            onAsk={discussion.ask}
            onAdd={(fields) => add(index, fields)}
            onUpdate={(key, patch) => edit({ type: "update", key, patch })}
            onDelete={remove}
          />
        ))}
      </Board>
      <ConversationDock doc={doc} chat={discussion} busy={busy} />
      {playback && <PlayTrip {...playback} cover={cover} onExit={key => {
        setPlayback(undefined);
        if (key && findStop(doc, key)) {
          setHighlight(key);
          setFocus({ kind: "stop", key, target: "toggle" });
        } else if (key?.startsWith("overnight-")) {
          setHighlight(key);
        }
      }} />}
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
