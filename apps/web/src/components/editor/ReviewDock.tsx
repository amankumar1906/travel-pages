"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUp, ArrowUpRight, Check, ChevronDown, CloudSun, Compass, LoaderCircle, MapPin,
  MessageCircle, RotateCw, Square, X,
} from "lucide-react";
import { formatDay, LIMITS, type Thread, type Turn } from "@itinerary/schema";
import { newKey, reduce, type Doc } from "@/lib/editor";
import { previewMove, type Finding } from "@/lib/planner";
import { previewChange } from "@/lib/change-preview";
import type { Discussion } from "./useDiscussion";
import styles from "./tools.module.css";

type Props = { doc: Doc; chat: Discussion };

export function ReviewDock({ doc, chat }: Props) {
  const started = chat.thread.reviewed || !!chat.thread.turns.length;
  const label = chat.thread.pending ? "Review change" : started ? "Trip chat" : "Review trip";
  const Icon = started ? MessageCircle : Compass;
  return (
    <div className={styles.dock} data-panel-open={chat.panel ? "" : undefined}>
      <button type="button" aria-label={label} title={label}
        aria-haspopup="dialog" aria-expanded={Boolean(chat.panel)}
        onClick={() => chat.panel ? chat.close() : void chat.open()}>
        <Icon size={18} /> {label}
        {chat.thread.pending ? <span>1</span> : chat.findings.length > 0 && <span>{chat.findings.length}</span>}
      </button>
      {chat.panel && <Drawer doc={doc} chat={chat} />}
    </div>
  );
}

function Drawer({ doc, chat }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const { thread, stream, task, selected, extras, locked } = chat;
  const { turns, pending, reviewed } = thread;
  const [expanded, setExpanded] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [stick, setStick] = useState(true);
  const count = doc.days.reduce((sum, day) => sum + day.stops.length, 0);
  const chatting = reviewed || !!turns.length || !!pending || !count;
  const items = selected ? chat.findings.filter(s => s.day === selected.day && s.stop === selected.index) : chat.findings;
  const showReview = !stream && (!!selected || expanded || (!turns.length && !pending));
  const showThread = !selected || stream || pending;
  const hasMessages = !!(turns.length || pending || stream);
  const canReview = count > 0 && !pending;
  const close = chat.close;
  const selectedKey = selected?.stop.key;

  // Keep the board usable beside the conversation. On small screens use the
  // native modal to trap focus and prevent the itinerary scrolling underneath.
  useLayoutEffect(() => {
    const element = dialog.current!;
    const wide = window.matchMedia("(min-width: 1220px)");
    const trigger = document.activeElement;
    const present = () => {
      if (element.open) element.close();
      if (wide.matches) element.show();
      else element.showModal();
      element.focus({ preventScroll: true });
    };
    present();
    wide.addEventListener("change", present);
    return () => {
      wide.removeEventListener("change", present);
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    function escape(e: KeyboardEvent) {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("dialog:modal, [data-dragging]")) close();
    }
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [close]);

  useLayoutEffect(() => {
    const el = body.current!;
    if (selectedKey && !stream && !pending) el.scrollTop = 0;
    else if (stick && !expanded && !showAll && hasMessages) el.scrollTop = el.scrollHeight;
  }, [selectedKey, expanded, stream, stick, thread, showAll, extras, pending, hasMessages]);

  function start() {
    setExpanded(true);
    setStick(false);
    setShowAll(false);
    chat.focus();
    body.current!.scrollTop = 0;
    void chat.review();
  }

  function discuss(item: Finding) {
    chat.focus(doc.days[item.day].stops[item.stop].key);
    input.current?.focus({ preventScroll: true });
  }

  function send() {
    if (!chat.draft.trim() || locked) return;
    setExpanded(false);
    setStick(true);
    setShowAll(false);
    void chat.send();
  }

  function follow() {
    setExpanded(false);
    setShowAll(false);
    setStick(true);
  }

  return createPortal(
    <dialog className={styles.panel} ref={dialog} aria-labelledby="review-heading" tabIndex={-1}
      onCancel={e => { e.preventDefault(); close(); }}
      onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div className={styles.inside}>
        <header>
          <div>
            <p className={styles.kicker}><Compass size={15} /> {chat.shared ? "Shared with this trip" : "Example trip"}</p>
            <h2 id="review-heading">{chatting ? "Trip chat" : "Trip review"}</h2>
          </div>
          <div className={styles.headActions}>
            {chatting && canReview && <button className={styles.close} type="button" title="Review again"
              aria-label="Review again" disabled={locked} onClick={start}><RotateCw size={17} /></button>}
            <button type="button" className={styles.close} aria-label="Close review" onClick={close}><X size={19} /></button>
          </div>
        </header>

        <div className={styles.body} ref={body} onScroll={e => {
          if (!stream) return;
          const el = e.currentTarget;
          setStick(el.scrollHeight - el.clientHeight - el.scrollTop < 40);
        }}>
          {selected && <button className={styles.link} onClick={() => { chat.focus(); setExpanded(true); }}>← All trip feedback</button>}
          {!selected && hasMessages && (
            <button className={styles.summaryToggle} aria-expanded={showReview} onClick={() => {
              setExpanded(!showReview);
              setStick(false);
            }}>
              <Compass size={16} /> {items.length ? items.length + (items.length === 1 ? " suggestion" : " suggestions") : "Trip overview"}
              <ChevronDown size={16} />
            </button>
          )}
          {showReview && <>
            {!items.length && !selected && <Overview doc={doc} chat={chat} count={count} />}
            {items.map((item, i) => (
              <Advice key={i} doc={doc} item={item} chat={chat} ask={() => discuss(item)} follow={follow} />
            ))}
            {reviewed && !selected && extras.weather && (
              <section className={styles.forecast}>
                <h3><CloudSun size={18} /> Weather</h3>
                {extras.weather.length ? <>
                  {extras.weather.map(({ day, location, forecast }) => (
                    <p key={day}><strong>Day {day + 1} · {location}</strong><br />{forecast}</p>
                  ))}
                  <small>Microsoft Azure Maps · AccuWeather</small>
                </> : <p>No matching forecast. Forecasts cover the next five days and need a recognizable location.</p>}
              </section>
            )}
          </>}
          {showThread && <>
            {turns.length > 8 && !showAll && <button className={styles.link} onClick={() => setShowAll(true)}>Show earlier messages</button>}
            {turns.map((turn, i) => (showAll || i >= turns.length - 8) && (
              <Exchange key={i} turn={turn}>
                {extras.reference && extras.at === i && <div className={styles.reference}>
                  {extras.reference.text}<small>Microsoft Azure Maps{extras.reference.source === "weather" ? " · AccuWeather" : ""}</small>
                </div>}
                {chat.canUndo && i === turns.length - 1 && (
                  <button className={styles.link} disabled={locked} onClick={() => void chat.revert()}>Undo</button>
                )}
              </Exchange>
            ))}
            {pending && !stream && <Exchange turn={{ ...pending, answer: "" }}>
              <Proposal doc={doc} chat={chat} pending={pending} follow={follow} />
            </Exchange>}
            {stream && <Exchange turn={stream} streaming />}
          </>}
          <span className="visually-hidden" role="status">
            {task === "chat" ? "Writing a reply" : task === "save" ? "Saving" : pending ? "Proposed change ready" : turns.at(-1)?.answer}
          </span>
        </div>

        <footer>
          {chat.error && <div role="alert"><p className="error">{chat.error}</p>
            {chat.conflict && <button type="button" className={styles.link} onClick={() => void chat.open()}>Load latest trip</button>}
          </div>}
          {!chat.ready && <p role="status">Waiting for your edits to save…</p>}
          {task === "review" && <p role="status" className={styles.progress}><LoaderCircle className={styles.spin} size={16} /> Reviewing trip…</p>}
          {chatting ? <>
            {selected && <button type="button" className={styles.focus} onClick={() => chat.focus()} title="Ask about the whole trip">
              <MapPin size={14} /><span>Day {selected.day + 1} · {selected.stop.name}</span><X size={15} />
            </button>}
            <form className={styles.composer} onSubmit={e => { e.preventDefault(); send(); }}>
              <textarea ref={input} aria-label="Ask about your trip" rows={2} maxLength={1600}
                placeholder={selected ? "Ask about this stop…" : pending ? "Suggest a different change…" : "Ask about your trip…"}
                value={chat.draft} onChange={e => chat.setDraft(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    send();
                  }
                }} />
              {task === "chat" ? <button type="button" onClick={chat.cancel} aria-label="Stop reply"><Square size={13} fill="currentColor" /></button>
                : <button type="submit" disabled={locked || !chat.draft.trim()} aria-label="Send message"><ArrowUp size={19} /></button>}
            </form>
            <p className={styles.disclosure}>{pending ? "A new message replaces the pending proposal." :
              chat.shared ? "Everyone with the trip link can read this chat." : "Save a copy to keep this conversation."}</p>
          </> : task !== "review" && (
            <>
              <p>Azure OpenAI sees your stops, times, addresses, travel details and chat. Azure Maps checks the forecast. Card notes and photos stay out.</p>
              <button type="button" className="btn btn-primary" disabled={locked} onClick={start}>
                <Compass size={17} /> Run AI review
              </button>
            </>
          )}
        </footer>
      </div>
    </dialog>, document.body,
  );
}

function Overview({ chat, doc, count }: Props & { count: number }) {
  return <>
    <div className={styles.intro}>
      <h3><Check size={17} />{!count ? "Start planning" : chat.thread.reviewed ? "You’re all caught up" : "No timing conflicts detected"}</h3>
      <p>{!count ? "Ask for a stop to add to your first day." : chat.thread.reviewed
        ? "Ask for an alternative, adjust a time or check a route. You’ll see a preview before anything changes."
        : "Start times and travel times are checked as you edit. Run a review for suggestions and a forecast, then chat about your trip."}</p>
    </div>
    {count > 0 && <section className={styles.breakdown}>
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
    </section>}
  </>;
}

function Exchange({ turn, children, streaming }: { turn: Turn; children?: React.ReactNode; streaming?: boolean }) {
  return <div className={styles.exchange}>
    {turn.focus && <small>{turn.focus}</small>}
    {turn.question && <p className={styles.question}>{turn.question}</p>}
    <div className={styles.byline}><Compass size={15} />Travel Pages</div>
    {turn.answer || streaming ? <p className={styles.reply}>{turn.answer}{streaming && <i aria-hidden="true" />}</p> : null}
    {turn.outcome && <span className={styles.receipt}><Check size={15} /> {turn.outcome === "applied" ? "Change applied" : "Change undone"}</span>}
    {children}
  </div>;
}

function Proposal({ doc, chat, pending, follow }: Props & { pending: NonNullable<Thread["pending"]>; follow: () => void }) {
  const { change } = pending;
  const preview = useMemo(() => previewChange(doc, change), [doc, change]);
  const { kind, day, stop } = change;
  const current = kind === "add" ? undefined : doc.days[day]?.stops[stop];
  const target = current?.name || "";
  const place = [change.name || target, change.address ?? current?.address].filter(Boolean).join(", ");
  const title = { add: "Add a stop", update: "Update", move: "Move", replace: "Replace", remove: "Remove" }[kind];
  return <article className={styles.proposal}>
    <p className={styles.kicker}>Day {day + 1} · Proposed change</p>
    {preview ? <>
      <h3>{title} {target}</h3>
      <dl>
        {preview.rows.map(({ label, before, after }) => <div key={label}>
          <dt>{label}</dt>
          <dd>
            {before && <del>{before}</del>}
            {before && kind !== "remove" && <span aria-label="changes to"> → </span>}
            {kind !== "remove" && <strong>{after || "Clear"}</strong>}
          </dd>
        </div>)}
      </dl>
      {(kind === "replace" || kind === "add" || change.address) && (
        <a className={styles.verify} href={"https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(place)}
          target="_blank" rel="noreferrer">Check place on Google Maps <ArrowUpRight size={14} /></a>
      )}
      {kind === "replace" && change.time === null && current?.time && <p className={styles.hint}>Keeps the {current.time} start time.</p>}
      {preview.clearedLegs > 0 && <p className={styles.hint}>Resets {preview.clearedLegs === 1 ? "one travel connection" : preview.clearedLegs + " travel connections"}.</p>}
    </> : <p>This suggestion no longer fits the itinerary.</p>}
    <div className={styles.decisions}>
      <button className="btn btn-quiet" disabled={chat.locked} onClick={() => void chat.discard()}>Discard</button>
      {preview && <button className="btn btn-primary" disabled={chat.locked} onClick={() => {
        follow();
        const summary = preview.rows.filter(r => r.label !== "Notes").map(r => r.label + " " + (r.after || r.before)).join(" · ");
        const answer = [title + " " + target, summary || "Notes updated"].join(" · ");
        void chat.approve(preview.next, preview.key, { question: pending.question, answer, focus: pending.focus || "Day " + (day + 1) });
      }}>Approve</button>}
    </div>
  </article>;
}

function Advice({ doc, chat, item, ask, follow }: Props & { item: Finding; ask: () => void; follow: () => void }) {
  const day = doc.days[item.day];
  const stop = day.stops[item.stop];
  const next = previewMove(doc, item);
  const start = Math.min(item.stop, item.to);
  const end = Math.max(item.stop, item.to);
  const place = item.kind === "place";
  const disabled = chat.locked || !!chat.thread.pending;
  function accept() {
    let updated = next;
    let key = stop.key;
    if (place) {
      key = newKey();
      updated = reduce(doc, { type: "add", day: item.day, key, fields: { name: item.name, address: item.address, time: "", notes: "" } });
    }
    if (!updated) return;
    follow();
    void chat.approve(updated, key, { question: "", answer: place ? "Added " + item.name : item.title, focus: "Day " + (item.day + 1) }, item);
  }
  return (
    <article className={styles.advice}>
      <p className={styles.kicker}>Day {item.day + 1} · {item.local ? "Timing" : place ? "Nearby" : "Suggestion"}</p>
      <h3>{item.title}</h3>
      <p>{item.reason}</p>
      {item.kind === "tip" && <small><MapPin size={13} />{stop.name}</small>}
      {place && <div className={styles.place}>
        <a href={"https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(item.name + ", " + item.address)}
          target="_blank" rel="noreferrer">{item.name} <ArrowUpRight size={15} /></a>
        <small>Day {item.day + 1} · Anytime</small>
      </div>}
      {next && <>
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
        <p className={styles.hint}>New connections will need travel times.</p>
      </>}
      <div className={styles.decisions}>
        <button type="button" className={styles.discard} disabled={chat.locked} onClick={() => void chat.discard(item)}>Discard</button>
        {chat.thread.reviewed && !chat.selected && <button className="btn btn-quiet" onClick={ask} disabled={chat.locked}>Discuss</button>}
        {(next || (place && day.stops.length < LIMITS.activitiesPerDay)) &&
          <button className="btn btn-primary" disabled={disabled} onClick={accept}>
            {place ? "Approve addition" : item.local ? "Apply new order" : "Approve move"}
          </button>}
      </div>
    </article>
  );
}
