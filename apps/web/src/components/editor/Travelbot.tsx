import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, ArrowUpRight, CalendarClock, Check, ChevronDown, FileText, Paperclip, LoaderCircle,
  MapPin, Moon, Route, Send, Square, Utensils, X } from "lucide-react";
import { formatDay, webSourcesSchema, type Thread, type Turn } from "@itinerary/schema";
import { MAX_BOOKING_TEXT_CHARS, type ChatStage } from "@itinerary/shared/chat";
import { bookingFileKind, looksLikeBooking, screenshot } from "@/lib/booking";
import { previewChange } from "@itinerary/shared/change-preview";
import { PROPOSAL_FALLBACK, type Reference } from "@/lib/conversation";
import { type Doc } from "@itinerary/shared/editor";
import type { Discussion } from "./useDiscussion";
import { directions, travelDuration } from "./TravelLeg";
import { TicketPreview } from "./TicketPreview";
import { CaptureNotice } from "./CaptureNotice";
import { AirMail, BotMark as PaperPlane } from "../TravelbotArt";
import styles from "./tools.module.css";

type Props = { doc: Doc; chat: Discussion };

const activities: Record<ChatStage, string> = {
  route: "Checking the route with Azure Maps…",
  detour: "Comparing routes with Azure Maps…",
  weather: "Checking the forecast…",
  web: "Searching the web…",
  place: "Finding the place on Azure Maps…",
  proposal: "Preparing a change for approval…",
};

function tripChecks(turn?: Turn) {
  if (turn?.question !== "Build this itinerary." || !turn.answer.startsWith("Trip checked")) return;
  const [summary, ...days] = turn.answer.trim().split(/\n{2,}/);
  if (days.length) return { summary, days };
}

const labels = { route: "Route", weather: "Forecast", place: "Place" };

// The latest reply sits just above the composer. Bring newly opened details
// into the chat viewport, keeping the summary reachable for longer lists.
function revealChecks({ currentTarget }: React.SyntheticEvent<HTMLDetailsElement>) {
  if (currentTarget.open) currentTarget.scrollIntoView({ block: "nearest" });
}

function Evidence({ checks }: { checks?: Reference[] }) {
  if (!checks?.length) return null;
  const results = <div className={styles.reference}>
    {checks.map(({ source, text }, index) => <div key={index}>
      {checks.length > 1 && <strong>{labels[source]}</strong>}
      {text}
    </div>)}
    <small>Microsoft Azure Maps{checks.some(item => item.source === "weather") && " · AccuWeather"}</small>
  </div>;
  // Older replies put the actual answer (e.g. a walking time) in one result.
  if (checks.length === 1) return results;
  return <details className={styles.checks} onToggle={revealChecks}>
    <summary>What Travelbot checked ({checks.length}) <ChevronDown size={16} aria-hidden="true" /></summary>
    {results}
  </details>;
}

export function BotMark() {
  return <PaperPlane className={styles.mark} />;
}

function Welcome({ chat, suggest }: { chat: Discussion; suggest: (value: string) => void }) {
  const choices = chat.selected ? [
    [Route, "Find an alternative", "Propose a nearby replacement that fits the route and keeps this time slot."],
    [CalendarClock, "Find a better time", "When would this stop fit best?"],
    [Utensils, "Find food nearby", "Where should we eat near this stop?"],
  ] as const : [
    [CalendarClock, "Find time for a new stop", "Find the best time to add "],
    [Route, "Reorder a busy day", "What’s a better order for my stops on day "],
    [Utensils, "Find a lunch spot", "Suggest somewhere for lunch near "],
  ] as const;
  return <div className={styles.welcome}>
    <AirMail className={styles.airmail} />
    <h3>{chat.selected ? "About this stop" : "What’s next for your trip?"}</h3>
    <p>{chat.selected ? "Ask about " + chat.selected.stop.name + " or try one of these."
      : "Ask about your itinerary, paste a booking or attach a flight ticket. You approve every change."}</p>
    <div className={styles.starters}>
      {choices.map(([Icon, text, value]) => <button type="button" key={text} onClick={() => suggest(value)}>
        <Icon size={18} /> {text} <ArrowUpRight size={16} />
      </button>)}
    </div>
  </div>;
}

function TripMemory({ chat }: { chat: Discussion }) {
  const summary = chat.thread.memory?.summary;
  if (!summary || !Object.values(summary).some(values => values.length)) return null;
  const labels = { preferences: "Preferences", constraints: "Requirements", avoid: "Avoid", decisions: "Decisions" };
  return <details className={styles.checks}>
    <summary>Trip memory <ChevronDown size={16} aria-hidden="true" /></summary>
    <p>From earlier messages. Removing a detail updates memory for everyone and keeps the chat history.</p>
    {(Object.keys(labels) as (keyof typeof labels)[]).map(category => summary[category].length > 0 &&
      <section className={styles.facts} key={category}>
        <h3>{labels[category]}</h3>
        {summary[category].map((fact, index) => <div key={index}>
          <span>{fact}</span>
          <button type="button" className={styles.link} disabled={chat.locked} aria-label={"Forget " + fact}
            onClick={() => void chat.forget(category, index)}>Forget</button>
        </div>)}
      </section>)}
  </details>;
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
  const [ticket, setTicket] = useState<File>();
  const generation = useRef(0);
  const key = selected?.stop.key;
  const messages = turns.map((turn, index) => ({ turn, index })).filter(({ turn }) => turn.question);
  const started = messages.length > 0 || pending || stream;
  const disabled = !!stream || chat.task === "save";
  const activity = chat.task === "chat" && stream && (stream.stage
    ? activities[stream.stage]
    : !stream.answer.trim() && (attachment ? "Reading your booking…" : "Thinking through your trip…"));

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

  async function attach(source: File) {
    const current = ++generation.current;
    setReading(true);
    setUploadError("");
    try {
      if (bookingFileKind(source) === "pdf") {
        setTicket(source);
        return;
      }
      const url = await screenshot(source);
      if (generation.current === current) chat.setAttachment({ image: url });
    } catch (cause) {
      if (generation.current === current) setUploadError(cause instanceof Error ? cause.message : "Try a different image.");
    } finally {
      if (generation.current === current) setReading(false);
    }
  }

  return <>
    {ticket && <TicketPreview file={ticket} onClose={image => {
      setTicket(undefined);
      if (image) chat.setAttachment({ image });
    }} />}
    <div className={styles.body} ref={body} onScroll={e => {
      if (!stream) return;
      const el = e.currentTarget;
      stick.current = el.scrollHeight - el.clientHeight - el.scrollTop < 48;
    }}>
      {!started && <Welcome chat={chat} suggest={value => {
        chat.setDraft(value);
        input.current?.focus();
      }} />}
      <TripMemory chat={chat} />
      {messages.length > 8 && !showAll && <button className={styles.link} onClick={() => setShowAll(true)}>Show earlier messages</button>}
      {(showAll ? messages : messages.slice(-8)).map(({ turn, index }) => (
        <Exchange key={index} turn={turn}>
          <Evidence checks={extras.recentChecks?.[turns.length - 1 - index]} />
          {chat.canUndo && index === turns.length - 1 && (
            <button className={styles.link} disabled={locked} onClick={() => void chat.revert()}>Undo</button>
          )}
        </Exchange>
      ))}
      {pending && !stream && <Exchange turn={{ ...pending, answer: pending.answer === PROPOSAL_FALLBACK ? "" : pending.answer }}>
        <Evidence checks={extras.proposalChecks} />
        <Proposal doc={doc} chat={chat} pending={pending} follow={follow} />
      </Exchange>}
      {stream && <Exchange turn={stream} streaming={!activity && chat.task === "chat"} />}
      <span className={activity ? styles.progress : "visually-hidden"} role="status">
        {chat.task === "chat" ? activity || "Writing a reply" : chat.task === "save" ? "Saving" : pending ? "Proposed change ready"
          : tripChecks(turns.at(-1))?.summary ?? turns.at(-1)?.answer}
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
          {"image" in attachment ? "Booking image" : "Pasted booking"}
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
          <input type="file" ref={file} hidden accept=".pdf,application/pdf,image/jpeg,image/png,image/webp"
            onChange={e => {
              const image = e.target.files?.[0];
              e.target.value = "";
              if (image) void attach(image);
            }} />
          <button type="button" className={styles.attachButton} title="Attach a flight ticket or booking screenshot (PDF, JPEG, PNG or WebP)"
            disabled={disabled || reading || !!attachment} onClick={() => file.current?.click()}>
            {reading ? <LoaderCircle className={styles.spin} size={18} /> : <Paperclip size={18} />} Attach ticket
          </button>
          {chat.task === "chat" ? <button type="button" className={styles.send} onClick={chat.cancel} aria-label="Stop reply"><Square size={13} fill="currentColor" /></button>
            : <button type="submit" className={styles.send} disabled={locked || reading || (!chat.draft.trim() && !attachment)} aria-label="Send message"><ArrowUp size={19} /></button>}
        </div>
      </form>
      <p className={styles.disclosure}>{attachment ? "Remove private codes before sending to Azure AI. Messages and proposed card details are shared with this trip. Booking uploads are excluded from AI logs." :
        <>Azure AI sees your stops, stays and messages. Public queries may go to Azure web search.{" "}
          {chat.shared ? "Anyone with this trip link can read the chat." : "Save a copy to keep your conversation."}</>}
        {pending && " A new message replaces the pending proposal."}
        <CaptureNotice />
      </p>
    </footer>
  </>;
}

function WebSources({ sources }: { sources: NonNullable<Turn["sources"]> }) {
  // Shared conversations can also arrive from a saved link or a collaborator.
  const parsed = webSourcesSchema.safeParse(sources);
  if (!parsed.success) return null;
  return <ul role="list" aria-label="Web sources" className={styles.sources}>
    {parsed.data.map(({ title, url }, index) => (
      <li key={index}>
        <a href={url} target="_blank" rel="noopener noreferrer" title={title}>
          <span>{title}</span>
          <small>{new URL(url).hostname}</small>
          <ArrowUpRight size={14} aria-hidden="true" />
        </a>
      </li>
    ))}
  </ul>;
}

function Exchange({ turn, children, streaming }: { turn: Turn; children?: React.ReactNode; streaming?: boolean }) {
  const verification = tripChecks(turn);
  return <div className={styles.exchange}>
    {turn.focus && <small>{turn.focus}</small>}
    {turn.question && <p className={styles.question}>{turn.question}</p>}
    <div className={styles.byline}><Send size={14} />Travelbot</div>
    {turn.answer && <p className={styles.reply}>{verification?.summary ?? turn.answer}{streaming && <i aria-hidden="true" />}</p>}
    {turn.sources && <WebSources sources={turn.sources} />}
    {verification && <details className={styles.checks} onToggle={revealChecks}>
      <summary>Day-by-day checks <ChevronDown size={16} aria-hidden="true" /></summary>
      {verification.days.map((text, i) => <p key={i}>{text}</p>)}
    </details>}
    {turn.outcome && <span className={styles.receipt}><Check size={15} /> {turn.outcome === "applied" ? "Change applied" : "Change undone"}</span>}
    {children}
  </div>;
}

function Proposal({ doc, chat, pending, follow }: Props & { pending: NonNullable<Thread["pending"]>; follow: () => void }) {
  const { change } = pending;
  const preview = useMemo(() => previewChange(doc, change), [doc, change]);
  const { kind, day, stop } = change;
  const stay = preview?.stay;
  const current = kind === "add" || kind === "stay" ? undefined : doc.days[day]?.stops[stop];
  const target = kind === "stay" ? change.name : current?.name || "";
  const stops = preview?.next.days[day]?.stops;
  const index = stops?.findIndex(s => s.key === preview?.key) ?? -1;
  const neighbour = kind === "add" && stops && (index > 0 ? "After " + stops[index - 1].name
    : stops[1] && "Before " + stops[1].name);
  const place = [change.name || target, change.address ?? current?.address].filter(Boolean).join(", ");
  // A single directions link can represent both legs only for a consistent mode.
  const { inbound, outbound } = change.journeys ?? {};
  const mode = change.journeys ? inbound?.mode : current?.travel?.mode;
  const nextMode = change.journeys ? outbound?.mode : doc.days[day]?.stops[stop + 1]?.travel?.mode;
  const route = (kind === "replace" || kind === "add") && stops && index > 0 && stops[index + 1] &&
    (mode === "walk" || mode === "drive" || mode === "bike") && nextMode === mode
    ? directions(stops[index - 1], stops[index + 1], mode, stops[index]) : null;
  const title = { add: "Add a stop", update: "Update", move: "Move", replace: "Replace", remove: "Remove",
    stay: stay?.added ? "Stay at" : "Keep the stay at" }[kind];
  const nights = stay && (stay.nightCount === 1 ? "1 night" : stay.nightCount + " nights") +
    (stay.added === 0 ? " · No new nights" : stay.added < stay.nightCount ? " · " + stay.added + " new" : "");
  return <article className={styles.proposal}>
    {stay ? <p className={styles.kicker}><Moon size={14} aria-hidden="true" />{nights}</p> :
      <p className={styles.kicker}>Day {day + 1} · {doc.days[day] && formatDay(doc.days[day].date)}</p>}
    {preview ? <>
      <h3>{title} {target}</h3>
      {neighbour && <p className={styles.hint}>{neighbour}</p>}
      {stay ? <>
        {change.address && <p className={styles.hint}>{change.address}</p>}
        {stay.dates.map(({ checkIn, checkOut }) => <dl className={styles.stayDates} key={checkIn}>
          <div><dt>Check-in</dt><dd><strong>{checkIn}</strong></dd></div>
          <div><dt>Check-out</dt><dd><strong>{checkOut}</strong></dd></div>
        </dl>)}
        {stay.notices.map(note => <p key={note} className={styles.hint}>{note}</p>)}
      </> : <dl>
        {preview.rows.map(({ label, before, after }) => <div key={label}>
          <dt>{label}</dt>
          <dd>
            {before && <del>{before}</del>}
            {before && kind !== "remove" && <span aria-label="changes to"> → </span>}
            {kind !== "remove" && <strong>{after || "Clear"}</strong>}
          </dd>
        </div>)}
        {inbound && stops && <div>
          <dt>From</dt>
          <dd>{stops[index - 1].name} · <strong>{travelDuration(inbound.minutes)} {inbound.mode}</strong></dd>
        </div>}
        {outbound && stops && <div>
          <dt>To</dt>
          <dd>{stops[index + 1].name} · <strong>{travelDuration(outbound.minutes)} {outbound.mode}</strong></dd>
        </div>}
      </dl>}
      {(kind === "replace" || kind === "add" || stay || change.address) && (
        <a className={styles.verify} href={route || "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(place)}
          target="_blank" rel="noreferrer">Check {route ? "route" : "place"} on Google Maps <ArrowUpRight size={14} /></a>
      )}
      {kind === "replace" && current?.time && (change.time === null || change.time === current.time) &&
        <p className={styles.hint}>Keeps the {current.time} start time.</p>}
      {preview.clearedLegs > 0 && <p className={styles.hint}>Resets {preview.clearedLegs === 1 ? "one travel connection" : preview.clearedLegs + " travel connections"}.</p>}
    </> : <p>This suggestion no longer fits the itinerary.</p>}
    <div className={styles.decisions}>
      <button className="btn btn-quiet" disabled={chat.locked} onClick={() => void chat.discard()}>Discard</button>
      {preview && <button className="btn btn-primary" disabled={chat.locked} onClick={() => {
        follow();
        if (stay) {
          const dates = stay.dates.map(d => d.checkIn + " to " + d.checkOut);
          const answer = [title + " " + target, nights, ...dates, ...stay.notices].join(" · ");
          void chat.approve(preview.next, preview.key, { question: pending.question, answer });
          return;
        }
        const summary = preview.rows.filter(r => r.label !== "Notes").map(r => r.label + " " + (r.after || r.before)).join(" · ");
        const answer = [title + " " + target, summary || "Notes updated"].join(" · ");
        void chat.approve(preview.next, preview.key, { question: pending.question, answer, focus: pending.focus || "Day " + (day + 1) });
      }}>Approve</button>}
    </div>
  </article>;
}
