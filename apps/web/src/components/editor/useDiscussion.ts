import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { threadSchema, type StoredTrip, type Thread, type TripMemory, type Turn } from "@itinerary/schema";
import { sameDays, sameTrip } from "@/lib/merge-trip";
import { ApiError } from "@/lib/api";
import { findStop, fromTrip, toTrip, type Doc } from "@itinerary/shared/editor";
import { type Finding, type Review, reviewTrip } from "@/lib/planner";
import { findMissingPins, MAX_PIN_LOOKUPS } from "@/lib/places";
import { connections, dismissConnection, type Connection } from "@/lib/connections";
import { previewChange } from "@itinerary/shared/change-preview";
import type { ChatStage } from "@itinerary/shared/chat";
import {
  activeFindings, boundedThread, chatInput, chatReply, discardFinding, emptyThread,
  record, afterManualEdit, pendingAfterEdit, type Reference,
} from "@/lib/conversation";
import type { SharedPlan } from "./useAutosave";

type Undo = { before: Doc; thread: Thread; key?: string; review?: string };
type Mode = "review" | "chat";
export type Attachment = { image: string } | { bookingText: string };
type Session = { mode: Mode; key?: string };
type Extras = {
  weather?: { days: Review["weather"]; notice?: string };
  // Newest first so trimming the oldest saved turns cannot shift their checks.
  recentChecks?: Reference[][];
  proposalChecks?: Reference[];
};
type Apply = (next: Doc, key?: string) => void;

// PostgreSQL jsonb can return the same fields in a different order. Parse
// both copies in schema order and fail closed on an unfamiliar thread.
function sameThread(a: Thread, b: Thread) {
  const left = threadSchema.safeParse(a);
  const right = threadSchema.safeParse(b);
  return left.success && right.success && JSON.stringify(left.data) === JSON.stringify(right.data);
}

export function useDiscussion(doc: Doc, shared: SharedPlan | undefined, apply: Apply) {
  const [thread, setThread] = useState(() => shared?.initial ?? emptyThread());
  const [panel, setPanel] = useState<Session | null>(null);
  const [attachment, setAttachment] = useState<Attachment>();
  const [draft, setDraft] = useState("");
  const [stream, setStream] = useState<{ question: string; answer: string; stage?: ChatStage } | null>(null);
  const [task, setTask] = useState<"refresh" | "review" | "chat" | "pins" | "save" | null>(null);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [extras, setExtras] = useState<Extras>({});
  const controller = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const ready = !shared || shared.ready;
  const findings = activeFindings(doc, thread);
  const gaps = useMemo(() => connections(doc, thread), [doc, thread]);
  const selected = panel?.key ? findStop(doc, panel.key) : null;
  const locked = task !== null || !ready || conflict;
  const key = selected?.stop.key;

  const receive = useEffectEvent((latest: StoredTrip) => {
    if (writing.current) return;
    const current = toTrip(doc);
    const incoming = latest.thread ?? emptyThread();
    const daysUnchanged = sameDays(current.days, latest.trip.days);
    const answering = task === "chat";
    setUndo(null);
    // Chat never sends the trip title or cover and only saves the thread.
    // The shared session already advanced to the incoming revision.
    if (answering && daysUnchanged && sameThread(thread, incoming)) {
      if (!sameTrip(current, latest.trip)) apply({ ...latest.trip, days: doc.days });
      return;
    }
    cancel();
    setThread(incoming);
    setExtras({});
    setConflict(false);
    setError(answering ? "The trip changed while Travelbot was answering. Send your question again." : "");
    if (sameTrip(current, latest.trip)) return;
    if (daysUnchanged) {
      // Title and photo updates do not invalidate a question about a stop.
      apply({ ...latest.trip, days: doc.days });
      return;
    }
    // A reordered day may now have a different stop at the same position.
    // Detach the old target but keep the traveller’s unsent question.
    if (panel?.key && answering) setError("The stops changed. Send your question again or select a stop first.");
    else if (panel?.key && draft.trim()) setError("The itinerary changed. Your draft is now about the whole trip.");
    setPanel(previous => previous && { mode: previous.mode });
    apply(fromTrip(latest.trip));
  });
  const subscribe = shared?.subscribe;
  useEffect(() => subscribe?.(snapshot => receive(snapshot)), [subscribe]);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    if (!extras.recentChecks && !extras.proposalChecks && !extras.weather) return;
    const timer = setTimeout(() => setExtras({}), 10 * 60_000);
    return () => clearTimeout(timer);
  }, [extras]);

  function cancel() {
    if (writing.current) return;
    controller.current?.abort();
    controller.current = null;
    setStream(null);
    setTask(null);
  }

  function close() {
    cancel();
    setPanel(null);
    setAttachment(undefined);
    if (panel?.mode === "chat" && panel.key) setDraft("");
  }

  function edited(next: Doc) {
    cancel();
    setUndo(null);
    if (next.days === doc.days) return;
    const before = toTrip(doc).days;
    const after = toTrip(next).days;
    setThread(current => afterManualEdit(current, before, after));
    setExtras({});
    setPanel(current => current && { mode: current.mode });
  }

  function remainingProposal(next: Doc) {
    return thread.pending && pendingAfterEdit(thread.pending, toTrip(doc).days, toTrip(next).days);
  }

  function report(error: unknown) {
    if (error instanceof ApiError && error.status === 409) {
      setConflict(true);
      setError("Someone changed this trip. Load the latest version before continuing.");
    } else {
      setError(error instanceof Error ? error.message : "Couldn’t finish. Please try again.");
    }
  }

  function ask(stopKey: string, prompt: string) {
    if (writing.current) return;
    setDraft(prompt);
    setAttachment(undefined);
    void open("chat", stopKey);
  }

  async function open(mode: Mode, selectedKey?: string) {
    if (writing.current) return;
    if (task) cancel();
    if (mode === "review") {
      setAttachment(undefined);
      if (panel?.mode === "chat" && panel.key) setDraft("");
    }
    setPanel({ mode, key: selectedKey });
    setError("");
    if (!ready || !shared) return;
    const request = new AbortController();
    controller.current = request;
    setTask("refresh");
    try {
      const latest = await shared.refresh(request.signal);
      if (request.signal.aborted) return;
      if (latest) {
        setThread(latest.thread ?? emptyThread());
        setExtras({});
        setUndo(null);
        setPanel({ mode });
        if (selectedKey) {
          setError("This trip changed. Choose the stop again to use the latest version.");
        }
        apply(fromTrip(latest.trip));
      }
      setConflict(false);
    } catch (cause) {
      if (!request.signal.aborted) report(cause);
    } finally {
      if (controller.current === request) cancel();
    }
  }

  async function save(input: Thread, next?: Doc, highlight?: string) {
    if (writing.current || controller.current?.signal.aborted) return false;
    writing.current = true;
    setTask("save");
    setError("");
    try {
      const updated = boundedThread(input);
      await shared?.write(updated, next && toTrip(next));
      setThread(updated);
      if (next) {
        setExtras({});
        setPanel(current => current && { mode: current.mode });
        apply(next, highlight);
      }
      return true;
    } catch (cause) {
      report(cause);
      return false;
    } finally {
      writing.current = false;
      setTask(null);
    }
  }

  async function review() {
    if (locked) return;
    const request = new AbortController();
    controller.current = request;
    setTask("review");
    setError("");
    try {
      const result = await reviewTrip(doc, request.signal);
      if (request.signal.aborted) return;
      const ok = await save({ ...thread, reviewed: true, suggestions: result.suggestions });
      if (ok) {
        setExtras(current => ({ ...current, weather: { days: result.weather, notice: result.weatherNotice } }));
        setPanel(current => current && { mode: "review" });
        setUndo(null);
      }
    } catch (cause) {
      if (!request.signal.aborted) report(cause);
    } finally {
      if (controller.current === request) cancel();
    }
  }

  async function addPins(targets: { day: number; index?: number }[]) {
    if (locked || !targets.length || targets.length > MAX_PIN_LOOKUPS) return;
    const places = [];
    for (const { day, index } of targets) {
      const item = index === undefined ? doc.days[day].overnight : doc.days[day].stops[index];
      if (!item || !("name" in item) || item.pin) return;
      places.push({ name: item.name, address: item.address });
    }
    const request = new AbortController();
    controller.current = request;
    setTask("pins");
    setError("");
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]);
      const pins = await findMissingPins(places, signal);
      // A local edit, a new shared version or a closed drawer cancels this
      // lookup. A concurrent change during save is guarded by the revision.
      if (signal.aborted) return;
      const days = doc.days.slice();
      let added = 0;
      for (const [i, pin] of pins.entries()) {
        if (!pin) continue;
        const { day, index } = targets[i];
        const current = days[day];
        if (index === undefined) {
          if (current.overnight?.kind !== "stay") continue;
          days[day] = { ...current, overnight: { ...current.overnight, pin } };
        } else {
          // Adding precision to the same place preserves its travel details.
          const stops = current.stops.slice();
          stops[index] = { ...stops[index], pin };
          days[day] = { ...current, stops };
        }
        added++;
      }
      if (added) {
        const next = { ...doc, days };
        if (!await save({ ...thread, pending: remainingProposal(next) }, next)) return;
        setUndo({ before: doc, thread, review: added === 1 ? "Added 1 pin" : "Added " + added + " pins" });
      }
      return pins;
    } catch (cause) {
      if (!request.signal.aborted) {
        if (cause instanceof DOMException && cause.name === "TimeoutError") setError("Map search timed out. Try fewer places.");
        else report(cause);
      }
    } finally {
      if (controller.current === request) cancel();
    }
  }

  async function send() {
    const question = draft.trim() || (attachment ? "Find a slot for this booking and propose adding it." : "");
    if (!question || locked) return;
    const request = new AbortController();
    controller.current = request;
    setTask("chat");
    setError("");
    setStream({ question, answer: "" });
    try {
      // Attachments go to the model once. The thread stores only the caption.
      const input = { ...chatInput(doc, thread, question, key), ...attachment };
      const reply = await chatReply(input, request.signal, (answer, stage) => {
        if (!request.signal.aborted) setStream({ question, answer, stage });
      });
      if (request.signal.aborted) return;
      if (reply.change && !previewChange(doc, reply.change)) {
        throw new Error("That change doesn’t fit this plan. Try naming one stop and the change you want.");
      }
      const turn = {
        question,
        ...(attachment && { booking: true }),
        ...(reply.sources && { sources: reply.sources }),
        answer: reply.answer || "I checked this for you.",
        ...(selected && { focus: "Day " + (selected.day + 1) + " · " + selected.stop.name }),
      };
      // A compacted prefix and the reply are committed with one version
      // check. A cancelled or stale turn can never publish its memory.
      const updated = reply.memory ? { ...thread, memory: {
        summary: reply.memory.summary,
        covered: (thread.memory?.covered ?? 0) + reply.memory.covered,
      } } : thread;
      const next = reply.change ? { ...updated, pending: { ...turn, change: reply.change } }
        : record(updated, turn);
      if (await save(next)) {
        setPanel(current => current && { mode: current.mode });
        setDraft("");
        setAttachment(undefined);
        setExtras(current => {
          const checks = reply.references;
          if (reply.change) return { ...current, proposalChecks: checks.length ? checks : undefined };
          const recent = [checks, ...(current.recentChecks ?? [])].slice(0, next.turns.length);
          return { weather: current.weather, recentChecks: recent.some(list => list.length) ? recent : undefined };
        });
        setUndo(null);
      }
    } catch (cause) {
      if (!request.signal.aborted) {
        report(cause);
      }
    } finally {
      if (controller.current === request) cancel();
    }
  }

  async function discard(item?: Finding | Connection) {
    if (locked) return;
    const next = !item ? { ...thread, pending: null }
      : "id" in item ? dismissConnection(thread, item) : discardFinding(thread, item);
    if (await save(next)) {
      setUndo(null);
      if (item) setPanel(current => current && { mode: "review" });
      else setExtras(current => ({ ...current, proposalChecks: undefined }));
    }
  }

  async function approve(next: Doc, highlight: string | undefined, turn: Turn, issue?: Finding) {
    if (locked || next === doc) return;
    const changes = doc.days.map((day, index) => day !== next.days[index]);
    const retained = {
      ...thread, dismissed: [],
      suggestions: thread.suggestions.filter(s => s !== issue && !changes[s.day]),
    };
    // Review decisions do not create unsolicited messages in Travelbot.
    // A preview on an unrelated day is still valid after a review change.
    const pending = thread.pending;
    const updated = issue ? { ...retained, pending: remainingProposal(next) }
      : record(retained, {
        ...turn, ...(pending?.booking && { booking: true }),
        ...(pending?.sources && { sources: pending.sources }), outcome: "applied",
      });
    if (await save(updated, next, highlight)) {
      setUndo({ before: doc, thread: issue ? thread : { ...thread, pending: null },
        key: highlight, review: issue ? turn.answer : undefined });
    }
  }

  async function forget(category: keyof TripMemory, index: number) {
    const memory = thread.memory;
    if (locked || !memory?.summary[category][index]) return;
    // Keep the covered prefix so removing a remembered detail doesn't
    // cause its source messages to be summarized again next time.
    const summary = { ...memory.summary,
      [category]: memory.summary[category].filter((_, i) => i !== index) };
    if (await save({ ...thread, memory: { ...memory, summary } })) setUndo(null);
  }

  async function revert() {
    if (!undo || locked) return;
    const last = thread.turns.at(-1);
    const restored = !undo.review && last ? record(undo.thread, { ...last, outcome: "undone" }) : undo.thread;
    if (await save(restored, undo.before, undo.key)) setUndo(null);
  }

  return {
    thread, panel, draft, stream, task, error, conflict, extras, findings, gaps, selected,
    canUndo: Boolean(undo && !undo.review), reviewUndo: undo?.review, locked, shared: Boolean(shared), ready,
    attachment, setAttachment, ask,
    open, close, edited, review, addPins, send, discard, approve, revert, forget, cancel, setDraft,
    unfocus: () => setPanel(current => current && { mode: current.mode }),
  };
}

export type Discussion = ReturnType<typeof useDiscussion>;
