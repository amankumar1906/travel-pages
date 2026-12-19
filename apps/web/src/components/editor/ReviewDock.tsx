"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Check, CloudSun, Compass, LoaderCircle, MapPin, RotateCw, X } from "lucide-react";
import { formatDay, LIMITS } from "@itinerary/schema";
import { newKey, reduce, type Doc } from "@/lib/editor";
import { previewMove, type Finding } from "@/lib/planner";
import type { Discussion } from "./useDiscussion";
import { BotMark, Travelbot } from "./Travelbot";
import styles from "./tools.module.css";

type Props = { doc: Doc; chat: Discussion };

export function ReviewDock({ doc, chat }: Props) {
  const mode = chat.panel?.mode;
  return <>
    <div className={styles.entrances} data-panel-open={mode}>
      <div className={styles.dock}>
        <button type="button" aria-label="Review trip" aria-haspopup="dialog" aria-expanded={mode === "review"}
          onClick={() => mode === "review" ? chat.close() : void chat.open("review")}>
          <Compass size={18} /> Review trip
          {chat.findings.length > 0 && <span>{chat.findings.length}</span>}
        </button>
      </div>
      <button type="button" className={styles.launcher} aria-label="Travelbot"
        title={chat.thread.pending ? "Review a proposed change in Travelbot" : "Ask Travelbot about this trip"}
        tabIndex={mode === "chat" ? -1 : 0} aria-haspopup="dialog" aria-expanded={mode === "chat"} data-reviewing={mode === "review" ? "" : undefined}
        onClick={() => mode === "chat" ? chat.close() : void chat.open("chat")}>
        <BotMark /> Travelbot
        {chat.thread.pending && <span aria-label="Pending change" />}
      </button>
    </div>
    {mode && <Drawer doc={doc} chat={chat} mode={mode} />}
  </>;
}

function Drawer({ doc, chat, mode }: Props & { mode: "review" | "chat" }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = chat.close;
  const isBot = mode === "chat";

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

  const notices = <>
    {chat.error && <div role="alert"><p className="error">{chat.error}</p>
      {chat.conflict && <button type="button" className={styles.link}
        onClick={() => void chat.open(mode)}>Load latest trip</button>}
    </div>}
    {!chat.ready && <p role="status">Waiting for your edits to save…</p>}
  </>;

  return createPortal(
    <dialog className={styles.panel} ref={dialog} aria-labelledby="panel-heading" tabIndex={-1}
      onCancel={e => { e.preventDefault(); close(); }}
      onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div className={styles.inside}>
        <header>
          <div className={styles.identity}>
            {isBot && <BotMark />}
            <div>
              <h2 id="panel-heading">{isBot ? "Travelbot" : "Trip review"}</h2>
              <p className={styles.subtitle}>{isBot ? "AI assistant" : "Schedule & suggestions"} · {chat.shared ? "Shared with this trip" : "Example trip"}</p>
            </div>
          </div>
          <button type="button" className={styles.close} aria-label={isBot ? "Close Travelbot" : "Close review"}
            onClick={close}><X size={19} /></button>
        </header>
        {isBot ? <Travelbot doc={doc} chat={chat}>{notices}</Travelbot>
          : <Review doc={doc} chat={chat}>{notices}</Review>}
      </div>
    </dialog>, document.body,
  );
}

function Review({ doc, chat, children }: Props & { children: React.ReactNode }) {
  const body = useRef<HTMLDivElement>(null);
  const { selected, thread, extras, locked, findings, reviewUndo } = chat;
  const items = selected ? findings.filter(s => s.day === selected.day && s.stop === selected.index) : findings;
  const count = doc.days.reduce((sum, day) => sum + day.stops.length, 0);
  const reviewing = chat.task === "review";
  const top = () => { if (body.current) body.current.scrollTop = 0; };
  useLayoutEffect(top, [selected?.stop.key, reviewUndo]);
  return <>
    <div className={styles.body} ref={body}>
      {selected && <button className={styles.link} onClick={chat.unfocus}>← All trip feedback</button>}
      {!selected && items.length > 0 && <p className={styles.reviewCount}>
        {items.length} {items.length === 1 ? "suggestion" : "suggestions"} to consider
      </p>}
      {!items.length && !selected && <Overview doc={doc} chat={chat} count={count} />}
      {items.map((item, i) => (
        <Advice key={i} doc={doc} item={item} chat={chat} follow={top}
          ask={() => chat.ask(doc.days[item.day].stops[item.stop].key,
            "Can you help with this suggestion? “" + item.title + "” " + item.reason)} />
      ))}
      {thread.reviewed && !selected && extras.weather && (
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
    </div>
    <footer>
      {children}
      {reviewUndo && <div className={styles.reviewUndo} role="status">
        <Check size={16} /> <span>{reviewUndo}</span>
        <button type="button" className={styles.link} disabled={locked} onClick={() => void chat.revert()}>Undo</button>
      </div>}
      {count > 0 && <>
        {!thread.reviewed && <p>Azure OpenAI checks your stops, times, addresses and travel details. Azure Maps checks the forecast. Notes and photos stay out.</p>}
        <button type="button" className={thread.reviewed ? "btn btn-quiet" : "btn btn-primary"} disabled={locked}
          onClick={() => { top(); chat.unfocus(); void chat.review(); }}>
          {reviewing ? <><LoaderCircle className={styles.spin} size={16} /> Reviewing trip…</>
            : thread.reviewed ? <><RotateCw size={16} /> Review again</> : <><Compass size={17} /> Run AI review</>}
        </button>
      </>}
      {!count && <button type="button" className="btn btn-primary" onClick={() => void chat.open("chat")}>Ask Travelbot</button>}
    </footer>
  </>;
}

function Overview({ chat, doc, count }: Props & { count: number }) {
  return <>
    <div className={styles.intro}>
      <h3><Check size={17} />{!count ? "Start planning" : chat.thread.reviewed ? "You’re all caught up" : "No timing conflicts detected"}</h3>
      <p>{!count ? "Ask for a stop to add to your first day." : chat.thread.reviewed
        ? "There are no open suggestions. Run another review after changing your plans."
        : "Start times and travel times are checked as you edit. Run a review for suggestions and a forecast."}</p>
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

function Advice({ doc, chat, item, ask, follow }: Props & { item: Finding; ask: () => void; follow: () => void }) {
  const day = doc.days[item.day];
  const stop = day.stops[item.stop];
  const next = previewMove(doc, item);
  const start = Math.min(item.stop, item.to);
  const end = Math.max(item.stop, item.to);
  const place = item.kind === "place";
  const change = chat.thread.pending?.change;
  const affectsProposal = change && (change.day === item.day || change.toDay === item.day);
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
      {affectsProposal && (place || next) && <p className={styles.hint}>Applying this clears the pending Travelbot change for this day.</p>}
      <div className={styles.decisions}>
        <button type="button" className={styles.discard} disabled={chat.locked} onClick={() => void chat.discard(item)}>Discard</button>
        <button className="btn btn-quiet" onClick={ask} disabled={chat.locked}>Ask Travelbot</button>
        {(next || (place && day.stops.length < LIMITS.activitiesPerDay)) &&
          <button className="btn btn-primary" disabled={chat.locked} onClick={accept}>
            {place ? "Approve addition" : item.local ? "Apply new order" : "Approve move"}
          </button>}
      </div>
    </article>
  );
}
