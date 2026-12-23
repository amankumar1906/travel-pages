import { useEffect, useRef, useState } from "react";
import { CalendarDays, Check, Pause, Play } from "lucide-react";
import { formatDay, formatRange, pluralDays, type StoredTrip } from "@itinerary/schema";
import { batchInput, checkpoint, DRAFT_BATCH_SIZE, draftBatch, takeStart, type DraftProgress } from "@/lib/draft";
import { ApiError, loadTrip, saveReview } from "@/lib/api";
import { fromTrip } from "@itinerary/shared/editor";
import { Board } from "./Board";
import { CoverPhoto } from "./CoverPhoto";
import { EditorFrame } from "./EditorFrame";
import { StopSummary } from "./StopSummary";
import { TravelLeg } from "./TravelLeg";
import { TripMenu } from "./TripMenu";
import { BotMark } from "./Travelbot";
import { useLiveRoom } from "./useLiveRoom";
import styles from "./editor.module.css";
import progress from "./draft.module.css";

type Props = { stored: StoredTrip; finish: (saved: StoredTrip) => void; onMissing: () => void };
type Stage = DraftProgress["stage"] | "saving";
const labels = {
  checking: "Checking places and routes",
  repairing: "Adjusting stops",
  rechecking: "Checking changes",
  ready: "Ready to save",
  saving: "Saving",
};

export function DraftBoard({ stored, finish, onMissing }: Props) {
  const [snapshot, setSnapshot] = useState(stored);
  const [status, setStatus] = useState<"starting" | "running" | "paused" | "saving">("starting");
  const [error, setError] = useState("");
  const [batchEnd, setBatchEnd] = useState(0);
  const [steps, setSteps] = useState<Record<number, Stage>>({});
  const active = useRef<AbortController | null>(null);
  const room = useLiveRoom(stored.id, onMissing, status === "running");
  const [refresh, setRefresh] = useState(0);
  const [stale, setStale] = useState(false);
  const update = useRef(finish);
  useEffect(() => { update.current = finish; }, [finish]);

  // A collaborator can watch the same board fill without starting a second job.
  useEffect(() => {
    if (status !== "paused" || room.version <= snapshot.updatedAt) return;
    const request = new AbortController();
    loadTrip(stored.id, request.signal).then(latest => {
      if (request.signal.aborted || active.current) return;
      setStale(false);
      if (latest.thread?.planning) setSnapshot(latest);
      else update.current(latest);
    }).catch(() => { if (!request.signal.aborted) setStale(true); });
    return () => request.abort();
  }, [stored.id, room.version, room.connection, snapshot.updatedAt, status, refresh]);

  async function run(initial: StoredTrip, keep = false) {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    const signal = request.signal;
    setStatus(keep ? "saving" : "running");
    setError("");
    function showStage(index: number, stage: Stage) {
      if (!signal.aborted) setSteps(prior => ({ ...prior, [index]: stage }));
    }
    let current = initial;
    try {
      if (keep) {
        const { thread, trip } = checkpoint(current);
        const saved = await saveReview(stored.id, current.updatedAt, thread, trip);
        if (active.current === request) update.current(saved);
        return;
      }
      // Each request produces at most three days. Writes are serialized, so
      // the next batch always uses the saved days and the latest revision.
      while (current.thread?.planning) {
        const batch = batchInput(current);
        setBatchEnd(Math.min(batch.from + DRAFT_BATCH_SIZE, batch.plan.headings.length));
        setSteps({});
        for await (const event of draftBatch(batch, signal, ({ stage, index }) => showStage(index, stage))) {
          signal.throwIfAborted();
          showStage(event.index, "saving");
          const { thread, trip } = checkpoint(current, event);
          current = await saveReview(current.id, current.updatedAt, thread, trip);
          if (active.current !== request) return;
          if (!current.thread?.planning) {
            update.current(current);
            return;
          }
          setSnapshot(current);
          signal.throwIfAborted();
        }
      }
    } catch (cause) {
      if (active.current !== request) return;
      if (cause instanceof ApiError && cause.status === 409) {
        const latest = await loadTrip(stored.id).catch(() => null);
        if (active.current !== request) return;
        if (latest && !latest.thread?.planning) return update.current(latest);
        if (latest) setSnapshot(latest);
        setError("This itinerary changed in another window. Your saved days are safe.");
      } else if (!signal.aborted) {
        setError(cause instanceof Error && !(cause instanceof TypeError) ? cause.message : "Connection interrupted. Your completed days are saved.");
      }
    } finally {
      if (active.current === request) {
        active.current = null;
        setStatus("paused");
      }
    }
  }

  useEffect(() => {
    const start = setTimeout(() => {
      if (takeStart(stored.id)) void run(stored);
      else setStatus("paused");
    }, 0);
    return () => {
      clearTimeout(start);
      active.current?.abort();
      active.current = null;
    };
  // Start only on the initial handoff, never on a presence or progress update.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stored]);

  const { trip } = snapshot;
  const { headings, nextDay, reasons } = snapshot.thread!.planning!;
  const { days } = fromTrip(trip);
  const paused = status === "paused";
  const running = status === "starting" || status === "running";
  const watching = paused && room.hasPlanner;
  const overlapping = !!steps[nextDay + 1];
  const range = batchEnd > nextDay + 1 ? "days " + (nextDay + 1) + "–" + batchEnd : "day " + (nextDay + 1);
  const summary = !overlapping && steps[nextDay] ? labels[steps[nextDay]] + " · Day " + (nextDay + 1)
    : "Planning " + range + " of " + days.length;
  return <EditorFrame status={<span className={progress.indicator}><BotMark /> Travelbot</span>}>
    <header className={styles.cover} data-cover={trip.cover}>
      <CoverPhoto cover={trip.cover!} eager />
      {paused && (
        <div className={styles.coverActions}>
          <TripMenu id={stored.id} version={snapshot.updatedAt} title={trip.title} onMissing={onMissing}
            disabled={watching || stale || room.version > snapshot.updatedAt} />
        </div>
      )}
      <div className={styles.titleBlock}>
        <h1 className={styles.title}>{trip.title}</h1>
        <p className={styles.meta}><CalendarDays size={17} />{pluralDays(days.length)} · {formatRange(days[0].date, days.at(-1)!.date)}</p>
      </div>
    </header>
    <div className={progress.progress}>
      <div role="status" className={progress.status}>
        <strong>{watching ? "Travelbot is planning" : running ? summary : paused ? "Continue your itinerary" : "Saving itinerary…"}</strong>
        <span>{nextDay ? nextDay + " of " + days.length + " days saved" : "Your trip link is ready"}</span>
      </div>
      <div className={progress.buttons}>
        {running && <button type="button" className="btn btn-quiet btn-small" disabled={status === "starting"} onClick={() => active.current?.abort()}><Pause size={14} />Pause</button>}
        {stale && <button type="button" className="btn btn-quiet btn-small" onClick={() => setRefresh(n => n + 1)}>Retry loading days</button>}
        {paused && !watching && !stale && <>
          <button type="button" className="btn btn-quiet btn-small" onClick={() => void run(snapshot, true)}>Keep this itinerary</button>
          <button type="button" className="btn btn-primary btn-small" onClick={() => void run(snapshot)}><Play size={14} /> Resume planning</button>
        </>}
      </div>
      <progress value={nextDay} max={days.length} aria-label="Days saved" />
      {error && <p className="error" role="alert">{error}</p>}
    </div>
    <Board days={days} onDrop={() => {}} announce={() => {}}>
      {days.map(({ date, stops }, index) =>
        <li className={styles.day} key={date} data-column={index} id={"day-" + (index + 1)}>
          <section aria-labelledby={"date-" + index}>
            <header className={styles.dayHeader}>
              <button type="button" data-focus-day={index} aria-label={"Zoom to Day " + (index + 1)}
                className={styles.focusDay} title={"Zoom to Day " + (index + 1)} />
              <h2 id={"date-" + index} className={styles.dayHeading}>
                <span className={styles.dayNumber}><span>Day </span>{index + 1}</span>
                <time className={styles.dayTitle} dateTime={date}>{formatDay(date)}</time>
              </h2>
              {index < nextDay && <Check color="#487356" size={17} />}
            </header>
            {index < nextDay && !stops.length ? <p className={progress.reason}>{reasons[index]}</p> : stops.length ? <>
              <ol className={styles.stops}>
                {stops.map((stop, i) => <li className={styles.stop + " " + progress.card} key={i} data-draft-row={i} style={{ animationDelay: i * 85 + "ms" }}>
                  <div className={styles.summary} data-draft-summary=""><StopSummary stop={stop} /></div>
                  {stops[i + 1] && <span inert><TravelLeg from={stop} to={stops[i + 1]} onSave={() => {}} /></span>}
                </li>)}
              </ol>
              <p className={progress.reason}>{reasons[index]}</p>
            </> : <div className={progress.waiting}
              data-working={(watching && index === nextDay) || (running && index < batchEnd && steps[index] !== "ready") || undefined}>
              <span>{headings[index]}</span>
              {running && overlapping && steps[index] && <small>{labels[steps[index]]}</small>}
            </div>}
          </section>
        </li>)}
    </Board>
  </EditorFrame>;
}
