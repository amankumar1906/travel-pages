import { useEffect, useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { OpsDetails } from "@itinerary/schema";
import { count, elapsed, time } from "./metrics";
import s from "./ops.module.css";

export function CaptureSwitch() {
  const [until, setUntil] = useState<number | null>(null);
  const [pending, setPending] = useState(true);
  const [error, setError] = useState("");
  const hint = useId();

  async function capture(signal?: AbortSignal, enabled?: boolean) {
    try {
      const response = await fetch("/api/ops/capture", {
        signal, cache: "no-store", redirect: "error",
        ...(enabled !== undefined && {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled }),
        }),
      });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!signal?.aborted) setUntil(data.until);
    } catch {
      if (!signal?.aborted) setError("Couldn’t confirm capture status. Reopen the request log or sign in again.");
    } finally {
      if (!signal?.aborted) setPending(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => { if (!controller.signal.aborted) void capture(controller.signal); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!until) return;
    const timer = setTimeout(() => setUntil(null), until - Date.now());
    return () => clearTimeout(timer);
  }, [until]);

  return <div className={s.capture}>
    <label>
      <input type="checkbox" role="switch" aria-describedby={hint} checked={!!until}
        disabled={pending || !!error} onChange={e => {
          setPending(true);
          void capture(undefined, e.target.checked);
        }} />
      Capture my calls
    </label>
    <div>
      <p className={s.note} id={hint}>
        {until ? <strong>On until {time(new Date(until).toISOString())}. </strong> : "Capture this browser’s next 15 minutes of AI calls. "}
        Use sample trips only. Ops viewers can read redacted requests and responses for 24 hours.
        {until && " Refresh after a new request to inspect it."}
      </p>
      {error && <p className={s.warning} role="alert">{error}</p>}
    </div>
  </div>;
}

type ModelCall = OpsDetails["calls"][number];
const status = { completed: "Completed", failed: "Failed", incomplete: "Incomplete" };

// Chat inputs can start with hundreds of lines of itinerary data. Surface
// the exact question and tool name from the already redacted excerpts.
function previewFields(call: ModelCall) {
  try {
    const { input } = JSON.parse(call.request);
    const { output } = JSON.parse(call.response);
    const question = Array.isArray(input) ? input.findLast(item =>
      item?.role === "user" && typeof item.content === "string")?.content : input?.message;
    const tool = Array.isArray(output) && (output.some(item => item?.type === "web_search_call")
      ? "Web search" : output.find(item => item?.type === "function_call")?.name);
    return { question, tool };
  } catch { return {}; }
}

function Preview({ call }: { call: ModelCall }) {
  const { question, tool } = previewFields(call);
  if (typeof question !== "string" && typeof tool !== "string") return null;
  return <div className={s.preview}>
    {typeof question === "string" && <span><strong>Traveler</strong> <span>{question}</span></span>}
    {typeof tool === "string" && <span><strong>Tool</strong> <span>{tool}</span></span>}
  </div>;
}

function CallDetails({ call }: { call: ModelCall }) {
  return <section aria-label={"Model call " + call.index}>
    <div className={s.modelMeta}>
      <strong>{call.model}</strong>
      <span className={call.status === "completed" ? s.good : s.bad}>{status[call.status]}</span>
      <span>{elapsed(call.durationMs)}</span>
      {call.inputTokens !== undefined && <span>{count(call.inputTokens, "input token")}</span>}
      {call.cachedTokens !== undefined && <span>{call.cachedTokens} cached</span>}
      {call.outputTokens !== undefined && <span>{count(call.outputTokens, "output token")}</span>}
    </div>
    <Preview call={call} />
    <div className={s.bodies}>
      <div><h4>Request</h4>
        <pre tabIndex={0} aria-label="Model request">{call.request || "No request captured."}</pre>
      </div>
      <div><h4>Response</h4>
        <pre tabIndex={0} aria-label="Model response">{call.response || "No response captured."}</pre>
      </div>
    </div>
    {call.truncated && <small>Some content was shortened to fit the capture limit.</small>}
  </section>;
}

// Opened on demand. Only the selected trace lives in state, and closing it
// discards its text. Match by call number, not response completion order.
export function ModelCalls({ traceId, index }: { traceId: string; index?: number }) {
  const [details, setDetails] = useState<OpsDetails>();
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<number>();
  const source = index === undefined ? "evaluation" : "operator";

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const result = await fetch("/api/ops/details/" + encodeURIComponent(traceId), {
          cache: "no-store", signal, redirect: "error",
        });
        if (signal.aborted) return;
        if (result.status === 401) return setError("Sign in again to inspect this call.");
        if (result.status === 404) return setError("Details expired or were unavailable. Captures last 24 hours.");
        if (!result.ok) throw new Error();
        const data: OpsDetails = await result.json();
        if (data.id !== traceId || data.source !== source) throw new Error();
        if (!signal.aborted) setDetails(data);
      } catch {
        if (!signal.aborted) setError("Couldn’t load call details. Close and reopen to retry.");
      }
    }
    // A panel can unmount immediately, including during React's dev replay.
    queueMicrotask(() => { if (!signal.aborted) void load(); });
    return () => controller.abort();
  }, [traceId, source]);

  const calls = [...(details?.calls ?? [])].sort((a,b) => a.index - b.index);
  const current = calls.find(c => c.index === (index ?? selected ?? calls[0]?.index));
  return <div className={s.inspector}>
    {error ? <p className={s.warning} role="alert">{error}</p> :
      !details ? <p className={s.note} role="status">Loading call details…</p> :
      !current ? <p className={s.note} role="status">No details saved for this call.</p> : <>
        {index === undefined && calls.length > 1 && <div className={s.chooser} role="group" aria-label="Model calls">
          {calls.map(c => <button key={c.index} aria-pressed={c.index === current.index}
            onClick={() => setSelected(c.index)}>Call {c.index}</button>)}
        </div>}
        <CallDetails key={current.index} call={current} />
      </>}
  </div>;
}

export function EvaluationCalls({ traceId, name }: { traceId: string; name: string }) {
  const [open, setOpen] = useState(false);
  return <div className={s.caseCalls}>
    <button aria-label={"Model calls for " + name} aria-expanded={open} onClick={() => setOpen(!open)}>
      Model calls <ChevronDown size={14} />
    </button>
    {open && <ModelCalls traceId={traceId} />}
  </div>;
}
