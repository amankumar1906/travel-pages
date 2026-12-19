"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Check, CloudSun, Compass, Download, LoaderCircle, MapPin, Route, X } from "lucide-react";
import { formatDay, LIMITS } from "@itinerary/schema";
import { type Doc, toTrip } from "@/lib/editor";
import { previewMove, reviewTrip, type Finding, type Review } from "@/lib/planner";
import styles from "./tools.module.css";

type Props = {
  doc: Doc;
  findings: Finding[];
  review: Review | null;
  panel: { key?: string } | null;
  setPanel: (panel: Props["panel"]) => void;
  onReview: (review: Review) => void;
  onApply: (issue: Finding, next: Doc) => void;
  onAdd: (issue: Finding) => void;
  busy?: boolean;
  children: React.ReactNode;
};

export function EditorTools(props: Props) {
  const [exporting, setExporting] = useState(false);
  const [failed, setFailed] = useState(false);
  async function download() {
    setExporting(true);
    setFailed(false);
    try {
      const { exportPdf } = await import("@/lib/export-pdf");
      await exportPdf(toTrip(props.doc));
    } catch {
      setFailed(true);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className={styles.tools}>
      <div className={styles.buttons}>
        <button type="button" disabled={props.busy} onClick={() => props.setPanel({})}
          aria-label="Review trip" title="Review trip" aria-haspopup="dialog">
          <Compass size={18} /><span>Review trip</span>
          {props.findings.length > 0 && <i aria-hidden="true" />}
        </button>
        <button type="button" disabled={props.busy || exporting} aria-busy={exporting}
          onClick={download} aria-label="Export PDF" title="Export PDF">
          {exporting ? <LoaderCircle size={17} className={styles.spin} /> : <Download size={17} />}
          <span>{exporting ? "Exporting…" : "Export PDF"}</span>
        </button>
      </div>
      {props.children}
      {failed && <div className={styles.failure} role="alert">
        Couldn’t export the PDF. Please try again. <button className={styles.close} aria-label="Dismiss export error" onClick={() => setFailed(false)}><X size={14} /></button>
      </div>}
      {props.panel && <ReviewPanel {...props} />}
    </div>
  );
}

function ReviewPanel({ doc, panel, findings, review, setPanel, onReview, onApply, onAdd }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const close = () => setPanel(null);
  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => {
      request.current?.abort();
      element.close();
    };
  }, []);

  async function check() {
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setChecking(true);
    try {
      const result = await reviewTrip(doc, controller.signal);
      if (!controller.signal.aborted) {
        const suggestions = result.suggestions.filter(item => item.kind !== "move" || previewMove(doc, item));
        onReview({ ...result, suggestions });
        setPanel({});
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t review this trip.");
    } finally {
      if (!controller.signal.aborted) setChecking(false);
    }
  }

  const items = panel?.key ? findings.filter(item => doc.days[item.day].stops[item.stop].key === panel.key) : findings;
  const count = doc.days.reduce((n, day) => n + day.stops.length, 0);
  return createPortal(
    <dialog ref={dialog} className={styles.panel} aria-labelledby="review-heading"
      onCancel={e => { e.preventDefault(); close(); }}
      onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div className={styles.inside}>
        <header>
          <div>
            <p className={styles.kicker}><Compass size={16} /> Travel Pages</p>
            <h2 id="review-heading">Trip review</h2>
          </div>
          <button className={styles.close} onClick={close} aria-label="Close review"><X size={19} /></button>
        </header>
        <div className={styles.body} aria-busy={checking}>
          {panel?.key && <button className={styles.link} onClick={() => setPanel({})}>← All trip feedback</button>}
          {!items.length && (
            <div className={styles.intro}>
              {count > 0 && <h3><Check size={17} /> No timing conflicts detected</h3>}
              <p>{!count ? "Add a stop to start reviewing your itinerary." : review
                ? "No further suggestions for this plan."
                : "We check your start times and travel estimates as you edit. Run a review to spot backtracking, find places nearby and check the forecast."}</p>
            </div>
          )}
          {!panel?.key && !review && !items.length && count > 0 && (
            <section className={styles.breakdown}>
              <h3>Travel between stops</h3>
              {doc.days.map(({ date, stops }, index) => {
                const connections = stops.slice(1);
                const minutes = connections.reduce((n, s) => n + (s.travel?.minutes ?? 0), 0);
                const missing = connections.filter(s => s.travel?.minutes === undefined).length;
                return (
                  <div key={index}>
                    <span>Day {index + 1} <small>{formatDay(date)}</small></span>
                    <span>{!connections.length ? "—" : missing === connections.length ? "No times yet" :
                      minutes + " min" + (missing ? " · " + missing + " missing" : "")}</span>
                  </div>
                );
              })}
            </section>
          )}
          {items.map((item, index) => (
            <Advice key={index} doc={doc} item={item} onApply={onApply} onAdd={onAdd} />
          ))}
          {review && !panel?.key && (
            <section className={styles.forecast}>
              <h3><CloudSun size={18} /> Weather</h3>
              {review.weather.length ? (
                <>
                  {review.weather.map(({ day, location, forecast }) => (
                    <p key={day}><strong>Day {day + 1} · {location}</strong><br />{forecast}</p>
                  ))}
                  <small>Forecasts via Microsoft Azure Maps · AccuWeather</small>
                </>
              ) : <p>No matching forecast yet. Forecasts cover the next five days and need a recognizable location.</p>}
            </section>
          )}
        </div>
        <footer>
          {error && <p className="error" role="alert">{error}</p>}
          {!panel?.key && count > 0 && (
            <>
              <p>{review ? "Check AI suggestions before applying. Changes to stops clear this review."
                : "Azure OpenAI reviews stop names, addresses, dates, times and travel details. Azure Maps checks nearby forecasts. Notes and photos stay out."}</p>
              <button type="button" className="btn btn-primary" disabled={checking} onClick={check}>
                {checking ? <LoaderCircle className={styles.spin} size={17} /> : <Route size={17} />}
                <span aria-live="polite">{checking ? "Reviewing trip…" : review ? "Review again" : "Run AI review"}</span>
              </button>
            </>
          )}
        </footer>
      </div>
    </dialog>, document.body,
  );
}

function Advice({ doc, item, onApply, onAdd }: Pick<Props, "doc" | "onApply" | "onAdd"> & { item: Finding }) {
  const day = doc.days[item.day];
  const stop = day.stops[item.stop];
  const next = previewMove(doc, item);
  const start = Math.min(item.stop, item.to);
  const end = Math.max(item.stop, item.to);
  const place = item.kind === "place";
  return (
    <article className={styles.advice}>
      <p className={styles.kicker}>Day {item.day + 1} · {item.local ? "Timing" : place ? "Nearby · AI" : "AI suggestion"}</p>
      <h3>{item.title}</h3>
      <p>{item.reason}</p>
      {item.kind === "tip" && <small><MapPin size={13} />{stop.name}</small>}
      {place && (
        <div className={styles.place}>
          <a href={"https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(item.name + ", " + item.address)}
            target="_blank" rel="noreferrer">{item.name} <ArrowUpRight size={15} /></a>
          {day.stops.length < LIMITS.activitiesPerDay && <button className={styles.link} onClick={() => onAdd(item)}>Add to Day {item.day + 1}</button>}
        </div>
      )}
      {next && (
        <>
          <div className={styles.preview}>
            <p>Proposed order</p>
            {next.days[item.day].stops.slice(start, end + 1).map(target => (
              <div key={target.key}>
                <time>{target.time || "Anytime"}</time>
                <span>{target.name}
                  {target.time !== day.stops.find(s => s.key === target.key)?.time &&
                    <small>was {day.stops.find(s => s.key === target.key)?.time || "Anytime"}</small>}
                </span>
              </div>
            ))}
          </div>
          <p className={styles.hint}>Only Day {item.day + 1} changes. New connections will need travel times.</p>
          <button className="btn btn-quiet" onClick={() => onApply(item, next)}>Apply new order</button>
        </>
      )}
    </article>
  );
}
