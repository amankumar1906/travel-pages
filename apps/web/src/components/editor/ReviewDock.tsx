import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, Check, ChevronDown, ChevronLeft, ChevronRight, CloudSun, Compass, ListChecks, LoaderCircle, MapPin, Moon, RotateCw, Route, X } from "lucide-react";
import { formatDay, LIMITS } from "@itinerary/schema";
import { newKey, reduce, type Doc } from "@itinerary/shared/editor";
import { proposalTouchesDay } from "@itinerary/shared/change-preview";
import { previewMove, type Finding, type Forecast } from "@/lib/planner";
import { MAX_PIN_LOOKUPS } from "@/lib/places";
import type { Discussion } from "./useDiscussion";
import { CaptureNotice } from "./CaptureNotice";
import { BotMark, Travelbot } from "./Travelbot";
import { travelDuration, TravelTime } from "./TravelLeg";
import styles from "./tools.module.css";
import gaps from "./connections.module.css";
import places from "./location.module.css";
import times from "./travel-times.module.css";

type Props = { doc: Doc; chat: Discussion };

export function ReviewButton({ chat, busy }: { chat: Discussion; busy?: boolean }) {
  const mode = chat.panel?.mode;
  // Only an apparent transfer merits a badge. Routine details stay in the drawer.
  const count = chat.findings.length + chat.gaps.filter(g => g.kind === "overnight").length;
  const description = "Check timing, routes and map pins, or ask AI for suggestions.";
  return <button type="button" className={styles.review} disabled={busy}
    aria-label="Trip checks" aria-haspopup="dialog" aria-expanded={mode === "review"}
    title={count ? count + " to check. " + description : description}
    onClick={() => mode === "review" ? chat.close() : void chat.open("review")}>
    <ListChecks size={20} />
    <span>Trip checks</span>
    {count > 0 && <span className={styles.badge}>{count}</span>}
  </button>;
}

export function ConversationDock({ doc, chat, busy }: Props & { busy?: boolean }) {
  const mode = chat.panel?.mode;
  return <>
    <div className={styles.entrances} data-panel-open={mode} data-conversations="">
      <button type="button" className={styles.launcher} aria-label="Travelbot" disabled={busy}
        title={chat.thread.pending ? "Review a proposed change in Travelbot" : "Ask Travelbot about this trip"}
        aria-haspopup="dialog" aria-expanded={mode === "chat"}
        onClick={() => mode === "chat" ? chat.close() : void chat.open("chat")}>
        <BotMark />Travelbot
        {chat.thread.pending && <span className={styles.pending} aria-label="Pending change" />}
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
              <h2 id="panel-heading">{isBot ? "Travelbot" : "Trip checks"}</h2>
              <p className={styles.subtitle}>{isBot ? "AI assistant" : "Timing, routes & pins"} · {chat.shared ? "Shared with this trip" : "Example trip"}</p>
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

function Weather({ doc, days, notice }: { doc: Doc; days: Forecast[]; notice?: string }) {
  const [expanded, setExpanded] = useState(false);
  const expandable = days.length > 5;
  const visible = expandable && !expanded ? days.slice(0, 3) : days;
  return <section className={styles.forecast}>
    <h3><CloudSun size={18} /> Weather</h3>
    {visible.map(({ day, location, forecast }) => (
      <p key={day}><strong>Day {day + 1} · {formatDay(doc.days[day].date)} · {location}</strong><br />{forecast}</p>
    ))}
    {expandable && <button type="button" className={styles.link} aria-expanded={expanded}
      onClick={() => setExpanded(!expanded)}>{expanded ? "Show fewer days" : "Show " + (days.length - 3) + " more days"}</button>}
    {notice && <p>{notice}</p>}
    {!notice && !days.length && <p>The forecast is unavailable right now. Try again later.</p>}
    {days.length > 0 && <small>Microsoft Azure Maps · AccuWeather</small>}
  </section>;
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
      {!items.length && !selected && <Overview chat={chat} count={count} />}
      {items.map((item, i) => (
        <Advice key={i} doc={doc} item={item} chat={chat} follow={top}
          ask={() => chat.ask(doc.days[item.day].stops[item.stop].key,
            "Can you help with this suggestion? “" + item.title + "” " + item.reason)} />
      ))}
      {!selected && <LocationChecks doc={doc} chat={chat} />}
      {!selected && chat.gaps.length > 0 && <Connections chat={chat} />}
      {!selected && doc.days.some(day => day.stops.length > 1) && <DailyTravel days={doc.days} />}
      {thread.reviewed && !selected && extras.weather && (
        <Weather doc={doc} {...extras.weather} />
      )}
    </div>
    <footer>
      {children}
      {reviewUndo && <div className={styles.reviewUndo} role="status">
        <Check size={16} /> <span>{reviewUndo}</span>
        <button type="button" className={styles.link} disabled={locked} onClick={() => void chat.revert()}>Undo</button>
      </div>}
      {count > 0 && <>
        <p className={styles.disclosure}>
          {!thread.reviewed && "Azure OpenAI checks your stops, times, addresses and travel details. Azure Maps checks the forecast. Notes and photos stay out."}
          <CaptureNotice />
        </p>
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

function Overview({ chat, count }: { chat: Discussion; count: number }) {
  const caughtUp = chat.thread.reviewed && !chat.gaps.length;
  return <>
    <div className={styles.intro}>
      <h3><Check size={17} />{!count ? "Start planning" : caughtUp ? "You’re all caught up" : "No timing conflicts detected"}</h3>
      <p>{!count ? "Ask for a stop to add to your first day." : caughtUp
        ? "There are no open suggestions. Run another review after changing your plans."
        : "We check the time between stops as you edit. Run an AI review for suggestions and a weather forecast."}</p>
    </div>
  </>;
}

function DailyTravel({ days }: { days: Doc["days"] }) {
  const [choice, setChoice] = useState(() => days.findIndex(day => day.stops.length > 1));
  const [expanded, setExpanded] = useState(false);
  const index = Math.min(choice, days.length - 1);
  const { stops } = days[index];
  const listId = useId();
  const journeys = stops.slice(1);
  const missing = journeys.filter(stop => stop.travel?.minutes === undefined).length;
  const total = journeys.reduce((sum, stop) => sum + (stop.travel?.minutes ?? 0), 0);
  const estimated = journeys.some(({ travel }) => travel?.minutes !== undefined && travel.source === "estimate");
  const duration = missing === journeys.length ? "No travel times yet" : travelDuration(total, estimated);
  const count = journeys.length + (journeys.length === 1 ? " journey" : " journeys");
  return <section className={times.section} aria-label="Travel time">
    <div className={times.heading}>
      <h3>Travel time</h3>
      {days.length > 1 ? <div className={times.day}>
        <select aria-label="Travel day" value={index} onChange={e => setChoice(Number(e.target.value))}>
          {days.map((day, i) => <option key={i} value={i}>Day {i + 1} · {formatDay(day.date)}</option>)}
        </select>
        <ChevronDown size={14} aria-hidden="true" />
      </div> : <span>{formatDay(days[0].date)}</span>}
    </div>
    {!journeys.length ? <p>{stops.length ? "Only one stop planned." : "No stops planned."}</p> : <>
      <button type="button" className={times.toggle} aria-controls={listId} aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>
        <span className={times.total}>
          {estimated && <span className="visually-hidden">Estimated travel time </span>}
          <strong title={estimated ? "Estimated travel time" : undefined}>{duration}</strong>
          {missing > 0 && missing < journeys.length
            ? " recorded · " + missing + (missing === 1 ? " time missing" : " times missing")
            : " · " + count}
        </span>
        <span className={times.ends}>
          <span>{stops[0].name}</span> → <span>{stops[stops.length - 1].name}</span>
        </span>
        <ChevronDown size={18} aria-hidden="true" />
      </button>
      <ol id={listId} hidden={!expanded} className={times.journeys} aria-label={"Day " + (index + 1) + " journeys"}>
        {journeys.map((stop, i) => <li key={stop.key}>
          <span>{stops[i].name} → {stop.name}</span>
          <TravelTime travel={stop.travel} review />
        </li>)}
      </ol>
    </>}
  </section>;
}

// Let the drawer release focus before opening the stop, stay or travel editor.
function openEditor(chat: Discussion, trigger: HTMLElement | null) {
  if (!trigger) return;
  chat.close();
  requestAnimationFrame(() => {
    if (!trigger.isConnected) return;
    trigger.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    trigger.focus({ preventScroll: true });
    trigger.click();
  });
}

function LocationChecks({ doc, chat }: Props) {
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [misses, setMisses] = useState(() => new Set<string>());
  const list = useRef<HTMLUListElement>(null);
  const unpinned = doc.days.flatMap((day, i) => {
    const rows: { day: number; index?: number; name: string; key: string; selector: string }[] =
      day.stops.flatMap((stop, j) => stop.pin ? [] : [{
        day: i, index: j, name: stop.name, key: stop.key, selector: `[data-live="stop-${i}-${j}"] [data-summary]`,
      }]);
    if (day.overnight?.kind === "stay" && !day.overnight.pin) {
      rows.push({ day: i, name: day.overnight.name, selector: "#overnight-" + i,
        key: JSON.stringify([day.date, day.overnight.name, day.overnight.address]) });
    }
    return rows;
  });
  if (!unpinned.length) return null;
  // Put unchecked places ahead of ambiguous matches so the next batch
  // progresses through the trip even when the first twelve were all misses.
  const remaining = unpinned.filter(row => !misses.has(row.key));
  const manual = unpinned.filter(row => misses.has(row.key));
  const rows = [...remaining, ...manual];
  const selected = selection ? rows.filter(row => selection.has(row.key)) : remaining.slice(0, MAX_PIN_LOOKUPS);
  const looking = chat.task === "pins";

  async function find() {
    const pins = await chat.addPins(selected);
    if (!pins) return;
    const unresolved = new Set(misses);
    selected.forEach(({ key }, i) => pins[i] ? unresolved.delete(key) : unresolved.add(key));
    setMisses(unresolved);
    setSelection(null);
    if (list.current) list.current.scrollTop = 0;
  }

  return <details className={places.checks}>
    <summary><MapPin size={16} /> Check locations <span>{unpinned.length}</span><ChevronRight size={16} /></summary>
    <p role="status">{manual.length > 0
      ? "No clear match for " + manual.length + (manual.length === 1 ? " place." : " places.")
      : "Azure Maps checks selected names and addresses."} Choose a place to drop a pin yourself.</p>
    <button type="button" className={places.match} disabled={chat.locked || !selected.length} onClick={find}>
      {looking ? <><LoaderCircle size={15} className={styles.spin} /> Finding pins…</>
        : <>Find and add pins{selected.length > 0 && " (" + selected.length + ")"}</>}
    </button>
    {rows.length > MAX_PIN_LOOKUPS && <p>Choose up to {MAX_PIN_LOOKUPS} places at a time.</p>}
    <ul ref={list}>{rows.map(row => <li key={row.key}>
      <label>
        <input type="checkbox" aria-label={"Find pin for Day " + (row.day + 1) + " " + row.name}
          checked={selected.includes(row)} disabled={chat.locked || (selected.length >= MAX_PIN_LOOKUPS && !selected.includes(row))}
          onChange={event => {
            const keys = new Set(selected.map(item => item.key));
            if (event.target.checked) keys.add(row.key);
            else keys.delete(row.key);
            setSelection(keys);
          }} />
      </label>
      <button type="button" disabled={chat.locked} aria-haspopup="dialog"
        onClick={() => openEditor(chat, document.querySelector<HTMLElement>(row.selector))}>
        <span>Day {row.day + 1}</span>
        <strong>{row.name}{misses.has(row.key) && <small>Choose on map</small>}</strong><ChevronRight size={14} />
      </button>
    </li>)}</ul>
  </details>;
}

function Connections({ chat }: { chat: Discussion }) {
  const [cursor, setCursor] = useState(0);
  const total = chat.gaps.length;
  const index = Math.min(cursor, total - 1);
  const item = chat.gaps[index];
  const night = item.kind === "overnight";
  const label = "Day " + (item.day + 1);

  function open() {
    const trigger = item.kind === "overnight" ? document.getElementById("overnight-" + item.day)
      : document.querySelector<HTMLElement>(`[data-live="stop-${item.day}-${item.stop - 1}"] [data-travel]`);
    openEditor(chat, trigger);
  }

  return <section className={gaps.section} aria-label="Connections">
    <div className={gaps.heading}>
      <h3>Connections</h3>
      {total > 1 && <div className={gaps.pager}>
        <button type="button" aria-label="Previous connection" disabled={!index}
          onClick={() => setCursor(index - 1)}><ChevronLeft size={16} /></button>
        <span>{index + 1} / {total}</span>
        <button type="button" aria-label="Next connection" disabled={index === total - 1}
          onClick={() => setCursor(index + 1)}><ChevronRight size={16} /></button>
      </div>}
    </div>
    <div className={gaps.card}>
      <div aria-live="polite" aria-atomic="true">
        <span className={gaps.context}>
          {night ? <Moon size={15} /> : <Route size={15} />}
          {label}{night && " → " + (item.day + 2)}
        </span>
        <p>{item.text}</p>
      </div>
      <div className={gaps.actions}>
        <button type="button" disabled={chat.locked} onClick={open} aria-haspopup="dialog">
          {night ? "Plan overnight" : "Add travel"} <ArrowUpRight size={14} />
        </button>
        <button type="button" disabled={chat.locked} onClick={() => void chat.discard(item)}
          aria-label={`Dismiss ${item.kind} suggestion for ${label}`}>Dismiss</button>
      </div>
    </div>
  </section>;
}

function Advice({ doc, chat, item, ask, follow }: Props & { item: Finding; ask: () => void; follow: () => void }) {
  const day = doc.days[item.day];
  const stop = day.stops[item.stop];
  const next = previewMove(doc, item);
  const start = Math.min(item.stop, item.to);
  const end = Math.max(item.stop, item.to);
  const place = item.kind === "place";
  const change = chat.thread.pending?.change;
  const affectsProposal = change && proposalTouchesDay(change, item.day);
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
