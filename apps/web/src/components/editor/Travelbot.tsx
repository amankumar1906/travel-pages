"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, ArrowUpRight, CalendarClock, Check, FileText, ImagePlus, LoaderCircle,
  MapPin, Route, Send, Square, Utensils, X } from "lucide-react";
import { formatDay, type Thread, type Turn } from "@itinerary/schema";
import { MAX_BOOKING_TEXT_CHARS } from "@/lib/chat";
import { looksLikeBooking, screenshot } from "@/lib/booking";
import { previewChange } from "@/lib/change-preview";
import { type Doc } from "@/lib/editor";
import type { Discussion } from "./useDiscussion";
import styles from "./tools.module.css";

type Props = { doc: Doc; chat: Discussion };

export function BotMark() {
  return <svg className={styles.mark} viewBox="0 0 40 40" fill="none" aria-hidden="true">
    <circle cx="20" cy="20" r="20" fill="currentColor" />
    <path d="m8 18 24-9-8.9 23-4.4-10-10.7-4Z" fill="#fffbf0" stroke="#fffbf0" strokeLinejoin="round" strokeWidth="1.4" />
    <path d="m16 21 15-11-11.6 13.1-.6 4.4-2.8-6.5Z" fill="currentColor" />
  </svg>;
}

// An ink and paper illustration, echoing the postmark on the trip cover.
function AirMail() {
  return <svg viewBox="0 0 248 97" className={styles.airmail} fill="none" aria-hidden="true">
    <g strokeLinecap="round" strokeLinejoin="round">
      <g transform="rotate(-8 124 50)">
        <rect x="89" y="11" width="75" height="76" rx="2" fill="#f7ecdc" stroke="#c9966b" strokeWidth="3.5" strokeDasharray="1 5" />
        <path d="M96 18h61v62H96z" fill="#faf4e8" stroke="#c48652" strokeWidth=".8" />
        <circle cx="137" cy="37" r="10" fill="#d16643" />
        <path d="M97 57l13-15 5 5 10-12 20 21 6-5 5 5v22H97Z" fill="#957453" />
        <path d="m116 48 9-13 12 13-8-4 1 6-6-8-1 5-2-2Z" fill="#fff8eb" />
        <path d="M97 53q13 1 25 10 17-13 34-9v24H97Z" fill="#425a4a"/>
        <path d="M97 64q38 6 59-4v18H97Z" fill="#e6dec1"/>
        <path d="m108 67 18 1m0 5 22-1m-44 2 9 1" stroke="#9c9777" />
      </g>
      <path d="M4 66q17-21 41-16c42 10 12-34-1-11s13 51 58 32" stroke="#af7046" strokeDasharray="3 4" strokeWidth="1.4" />
      <g stroke="#5b4535" opacity=".84">
        <circle cx="164" cy="56" r="21"/>
        <circle cx="164" cy="56" r="18.3" strokeDasharray="2.1 2"/>
        {[51,56,61].map(y => <path key={y} d={"M181 " + y + "q8-5 17 0t18 0t18 0"}/>)}
        <path d="m156 57 16-7-6 14-3-6-7-1Z" fill="#5b4535" />
      </g>
    </g>
  </svg>;
}

function Welcome({ chat, suggest }: { chat: Discussion; suggest: (value: string) => void }) {
  const choices = chat.selected ? [
    [Route, "Find an alternative", "Suggest a nearby alternative to this stop."],
    [CalendarClock, "Find a better time", "When would this stop fit best?"],
    [Utensils, "Find food nearby", "Where should we eat near this stop?"],
  ] as const : [
    [CalendarClock, "Find time for a new stop", "Find the best time to add "],
    [Route, "Reorder a busy day", "What’s a better order for my stops on day "],
    [Utensils, "Find a lunch spot", "Suggest somewhere for lunch near "],
  ] as const;
  return <div className={styles.welcome}>
    <AirMail />
    <h3>{chat.selected ? "About this stop" : "What’s next for your trip?"}</h3>
    <p>{chat.selected ? "Ask about " + chat.selected.stop.name + " or try one of these."
      : "Ask about your itinerary, paste a booking or attach a screenshot. You approve every change."}</p>
    <div className={styles.starters}>
      {choices.map(([Icon, text, value]) => <button type="button" key={text} onClick={() => suggest(value)}>
        <Icon size={18} /> {text} <ArrowUpRight size={16} />
      </button>)}
    </div>
  </div>;
}

export function Travelbot({ doc, chat, children }: Props & { children: React.ReactNode }) {
  const input = useRef<HTMLTextAreaElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const { thread, stream, extras, locked, selected, attachment } = chat;
  const { turns, pending } = thread;
  const [showAll, setShowAll] = useState(false);
  const stick = useRef(true);
  const [uploadError, setUploadError] = useState("");
  const [reading, setReading] = useState(false);
  const generation = useRef(0);
  const key = selected?.stop.key;
  const messages = turns.map((turn, index) => ({ turn, index })).filter(({ turn }) => turn.question);
  const started = messages.length > 0 || pending || stream;
  const disabled = !!stream || chat.task === "save";

  useEffect(() => () => { generation.current++; }, []);
  useEffect(() => {
    if (key && window.matchMedia("(pointer: fine)").matches) input.current?.focus({ preventScroll: true });
  }, [key]);
  useLayoutEffect(() => {
    const element = body.current!;
    if (!started) element.scrollTop = 0;
    else if (stick.current && !showAll) element.scrollTop = element.scrollHeight;
  }, [stream, thread, showAll, extras, started]);

  function follow() {
    setShowAll(false);
    stick.current = true;
  }

  function send() {
    if (locked || reading || (!chat.draft.trim() && !attachment)) return;
    setUploadError("");
    follow();
    void chat.send();
  }

  async function attach(image: File) {
    const current = ++generation.current;
    setReading(true);
    setUploadError("");
    try {
      const url = await screenshot(image);
      if (generation.current === current) chat.setAttachment({ image: url });
    } catch (cause) {
      if (generation.current === current) setUploadError(cause instanceof Error ? cause.message : "Try a different image.");
    } finally {
      if (generation.current === current) setReading(false);
    }
  }

  return <>
    <div className={styles.body} ref={body} onScroll={e => {
      if (!stream) return;
      const el = e.currentTarget;
      stick.current = el.scrollHeight - el.clientHeight - el.scrollTop < 48;
    }}>
      {!started && <Welcome chat={chat} suggest={value => {
        chat.setDraft(value);
        input.current?.focus();
      }} />}
      {messages.length > 8 && !showAll && <button className={styles.link} onClick={() => setShowAll(true)}>Show earlier messages</button>}
      {(showAll ? messages : messages.slice(-8)).map(({ turn, index }) => (
        <Exchange key={index} turn={turn}>
          {extras.reference && extras.at === index && <div className={styles.reference}>
            {extras.reference.text}<small>Microsoft Azure Maps{extras.reference.source === "weather" ? " · AccuWeather" : ""}</small>
          </div>}
          {chat.canUndo && index === turns.length - 1 && (
            <button className={styles.link} disabled={locked} onClick={() => void chat.revert()}>Undo</button>
          )}
        </Exchange>
      ))}
      {pending && !stream && <Exchange turn={{ ...pending, answer: "" }}>
        <Proposal doc={doc} chat={chat} pending={pending} follow={follow} />
      </Exchange>}
      {stream && <Exchange turn={stream} streaming />}
      <span className="visually-hidden" role="status">
        {chat.task === "chat" ? "Writing a reply" : chat.task === "save" ? "Saving" : pending ? "Proposed change ready" : turns.at(-1)?.answer}
      </span>
    </div>

    <footer className={styles.botFooter}>
      {children}
      {uploadError && <p className="error" role="alert">{uploadError}</p>}
      {selected && <button type="button" className={styles.focus} onClick={chat.unfocus} title="Ask about the whole trip" disabled={disabled}>
        <MapPin size={14} /><span>Day {selected.day + 1} · {selected.stop.name}</span><X size={15} />
      </button>}
      <form className={styles.composer} onSubmit={e => { e.preventDefault(); send(); }}>
        {attachment && !stream && <div className={styles.attachment}>
          {"image" in attachment
            ? <span style={{ backgroundImage: "url(" + attachment.image + ")" }} />
            : <FileText size={20} />}
          {"image" in attachment ? "Booking screenshot" : "Pasted booking"}
          <button type="button" aria-label="Remove attachment" disabled={disabled} onClick={() => {
            chat.setAttachment(undefined);
            setUploadError("");
          }}><X size={15} /></button>
        </div>}
        <textarea ref={input} aria-label="Ask about your trip" rows={2} maxLength={1600}
          placeholder={attachment ? "Add this booking to my trip" : selected ? "Ask about this stop…" :
            pending ? "Suggest a different change…" : "Ask anything or paste a booking…"}
          value={stream ? "" : chat.draft} readOnly={disabled}
          onChange={e => chat.setDraft(e.target.value)}
          onPaste={e => {
            if (disabled || reading) return e.preventDefault();
            const image = e.clipboardData.files[0];
            const text = e.clipboardData.getData("text/plain");
            if (!image && !looksLikeBooking(text)) return;
            e.preventDefault();
            if (attachment) return setUploadError("Remove the current attachment before adding another.");
            if (image) return void attach(image);
            if (text.trim().length > MAX_BOOKING_TEXT_CHARS) return setUploadError("Paste just the booking details, up to 12,000 characters.");
            setUploadError("");
            chat.setAttachment({ bookingText: text.trim() });
          }}
          onKeyDown={e => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }} />
        <div className={styles.sendRow}>
          <input type="file" ref={file} hidden accept="image/jpeg,image/png,image/webp"
            onChange={e => {
              const image = e.target.files?.[0];
              e.target.value = "";
              if (image) void attach(image);
            }} />
          <button type="button" className={styles.attachButton} title="Attach screenshot" aria-label="Attach screenshot"
            disabled={disabled || reading || !!attachment} onClick={() => file.current?.click()}>
            {reading ? <LoaderCircle className={styles.spin} size={18} /> : <ImagePlus size={18} />} Screenshot
          </button>
          {chat.task === "chat" ? <button type="button" className={styles.send} onClick={chat.cancel} aria-label="Stop reply"><Square size={13} fill="currentColor" /></button>
            : <button type="submit" className={styles.send} disabled={locked || reading || (!chat.draft.trim() && !attachment)} aria-label="Send message"><ArrowUp size={19} /></button>}
        </div>
      </form>
      <p className={styles.disclosure}>{attachment ? "Remove private codes before sending to Azure AI. Messages and proposed card details are shared with this trip." :
        chat.shared ? "Azure AI sees your stops and messages. Anyone with this trip link can read the conversation." : "Azure AI sees your stops and messages. Save a copy to keep your conversation."}
        {pending && " A new message replaces the pending proposal."}</p>
    </footer>
  </>;
}

function Exchange({ turn, children, streaming }: { turn: Turn; children?: React.ReactNode; streaming?: boolean }) {
  return <div className={styles.exchange}>
    {turn.focus && <small>{turn.focus}</small>}
    {turn.question && <p className={styles.question}>{turn.question}</p>}
    <div className={styles.byline}><Send size={14} />Travelbot</div>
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
  const stops = preview?.next.days[day]?.stops;
  const index = stops?.findIndex(s => s.key === preview?.key) ?? -1;
  const neighbour = kind === "add" && stops && (index > 0 ? "After " + stops[index - 1].name
    : stops[1] && "Before " + stops[1].name);
  const place = [change.name || target, change.address ?? current?.address].filter(Boolean).join(", ");
  const title = { add: "Add a stop", update: "Update", move: "Move", replace: "Replace", remove: "Remove" }[kind];
  return <article className={styles.proposal}>
    <p className={styles.kicker}>Day {day + 1} · {doc.days[day] && formatDay(doc.days[day].date)}</p>
    {preview ? <>
      <h3>{title} {target}</h3>
      {neighbour && <p className={styles.hint}>{neighbour}</p>}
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
