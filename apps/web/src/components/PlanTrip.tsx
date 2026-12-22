import { useNavigate } from "react-router";
import { ArrowRight, ArrowUp, LoaderCircle, Square } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatDay, formatRange, pluralDays } from "@itinerary/schema";
import { getBrief, startDraft, type BriefInput, type BriefProgress, type Plan } from "@/lib/draft";
import { CaptureNotice } from "./editor/CaptureNotice";
import { CoverPhoto } from "./editor/CoverPhoto";
import { BotMark } from "./TravelbotArt";
import styles from "./planning.module.css";

type Props = {
  building: boolean;
  setBuilding: (value: boolean) => void;
  onCreated: () => void;
};

function progressLabel(progress: BriefProgress | "sending") {
  if (progress === "sending") return "Sending your trip details";
  switch (progress.stage) {
    case "dates": return "Checking destination and dates";
    case "preferences": return "Organizing your preferences";
    case "outline": return progress.days ? "Outlining " + pluralDays(progress.days) : "Outlining each day";
    case "summary": return "Writing your trip summary";
    case "question": return "Preparing a follow-up question";
  }
}

function Summary({ plan }: { plan: Plan }) {
  return (
    <div className={styles.summary}>
      <div className={styles.details}>
        {plan.cover !== "plain" && (
          <div className={styles.photo}><CoverPhoto cover={plan.cover} /></div>
        )}
        <div>
          <h3>{plan.title}</h3>
          <p>{pluralDays(plan.headings.length)} · {formatRange(plan.start, plan.end)}</p>
        </div>
      </div>
      <p>{plan.preferences}</p>
      {!!plan.commitments?.length && (
        <details className={styles.commitments} onToggle={event => {
          if (event.currentTarget.open) event.currentTarget.scrollIntoView({ block: "nearest" });
        }}>
          <summary>Plans to keep ({plan.commitments.length})</summary>
          {plan.commitments.map((item, i) => (
            <p key={i}>{formatDay(item.date)}{item.time && " · " + item.time} · {item.name}
              {item.visitMinutes && " (" + item.visitMinutes + " min)"}</p>
          ))}
        </details>
      )}
    </div>
  );
}

export function PlanTrip({ building, setBuilding, onCreated }: Props) {
  const navigate = useNavigate();
  const [turns, setTurns] = useState<BriefInput["turns"]>([]);
  const [message, setMessage] = useState("");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [progress, setProgress] = useState<BriefProgress | "sending" | null>(null);
  const waiting = progress !== null;
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const empty = !waiting && !turns.length;
  const ready = plan && !waiting;

  useEffect(() => () => request.current?.abort(), []);
  useLayoutEffect(() => {
    const element = log.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [progress, turns, error]);

  function cancel() {
    request.current?.abort();
    request.current = null;
    setProgress(null);
    input.current?.focus();
  }

  async function send() {
    const question = message.trim();
    if (request.current || !question || building) return;
    const controller = new AbortController();
    request.current = controller;
    setProgress("sending");
    setError("");
    try {
      // Keep the original request as well as the most recent clarifications.
      const history = turns.length > 8 ? [turns[0], ...turns.slice(-7)] : turns;
      const reply = await getBrief(history, question,
        AbortSignal.any([controller.signal, AbortSignal.timeout(48_000)]),
        event => { if (request.current === controller) setProgress(event); });
      if (controller.signal.aborted) return;
      setTurns([...history, { question, answer: reply.answer }]);
      setPlan(reply.plan);
      setMessage("");
      if (!reply.plan) input.current?.focus({ preventScroll: true });
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(cause instanceof TypeError || cause instanceof DOMException
          ? "Couldn’t reach Travelbot. Check your connection and send again."
          : cause instanceof Error ? cause.message : "Travelbot couldn’t reply. Please try again.");
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        setProgress(null);
      }
    }
  }

  async function build() {
    if (!plan || building || waiting || message.trim()) return;
    setBuilding(true);
    setError("");
    try {
      const id = await startDraft(plan, turns);
      onCreated();
      navigate("/i/" + id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn’t save your plan. Please try again.");
    } finally {
      setBuilding(false);
    }
  }

  return (
    <section className={styles.planner} aria-label="Plan with Travelbot">
      <h2>Plan with <em>Travelbot</em></h2>
      <div className={styles.history} ref={log} role="log" aria-label="Trip planning conversation">
        {empty && (
          <div className={styles.hello}>
            <BotMark className={styles.mark} />
            <h3>Where are you headed?</h3>
            <p>Tell me when you’d like to go and what you’d love to do. Rough ideas are welcome.</p>
          </div>
        )}
        {turns.map(({ question, answer }, index) => (
          <div key={index} className={styles.turn}>
            <p className={styles.question}>{question}</p>
            <div className={styles.reply}><BotMark className={styles.mark} /><p>{answer}</p></div>
          </div>
        ))}
        {waiting && (
          <div className={styles.turn}>
            <p className={styles.question}>{message.trim()}</p>
            <div className={styles.reply}>
              <BotMark className={styles.mark} />
              <span className={styles.progress} role="status" aria-atomic="true">
                {progressLabel(progress)}<span className={styles.dots} aria-hidden="true"><i /><i /><i /></span>
              </span>
            </div>
          </div>
        )}
        {ready && <Summary plan={plan} />}
      </div>
      <div className={styles.controls}>
        {error && <p role="alert" className="error">{error}</p>}
        {ready && (
          <button type="button" className="btn btn-primary" onClick={build} disabled={!!message.trim() || building}>
            {building ? <><LoaderCircle size={17} className={styles.spin} /> Creating…</>
              : <>Build itinerary <ArrowRight size={17} /></>}
          </button>
        )}
        <form className={styles.composer} onSubmit={event => { event.preventDefault(); void send(); }}>
          <textarea
            ref={input}
            value={waiting ? "" : message}
            aria-label="Describe your trip"
            aria-describedby="planning-privacy"
            maxLength={1600}
            readOnly={waiting || building}
            rows={empty ? 3 : 1}
            placeholder={empty ? "Four days in Kyoto in April. We love gardens, street food and slow mornings."
              : ready ? "Want to change something?" : "Reply to Travelbot…"}
            onChange={event => setMessage(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
          />
          {waiting
            ? <button key="stop" type="button" onClick={cancel} aria-label="Stop reply"><Square size={14} fill="currentColor" /></button>
            : <button type="submit" aria-label="Send message" disabled={!message.trim() || building}><ArrowUp size={20} /></button>}
        </form>
        <p id="planning-privacy" className={styles.note}>Leave out private details. Azure AI and anyone with the trip link can read your messages.<CaptureNotice /></p>
      </div>
    </section>
  );
}
