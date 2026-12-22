import { useEffect, useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { OpsDetails } from "@itinerary/schema";
import { count, elapsed } from "./metrics";
import { useCapturePreference } from "@/lib/useCapturePreference";
import s from "./ops.module.css";

export function CaptureSwitch() {
  const hint = useId();
  const { state, saving, refresh } = useCapturePreference("/api/ops/capture");
  const pending = state === "loading" || saving;
  const active = state === "on";
  const error = state === "error";
  if (state === "unavailable") return <p className={s.note}>Model capture is unavailable on this server.</p>;
  return <div className={s.capture}>
    <label>
      <input type="checkbox" role="switch" aria-describedby={hint} checked={active}
        disabled={pending || error} onChange={e => void refresh(e.target.checked)} />
      Capture my calls
    </label>
    <div>
      <p className={s.note} id={hint}>
        {!error && (pending ? "Checking capture status… " : active
          ? <><strong>On in this browser.</strong> Capture stays on until you turn it off. </>
          : "Off in this browser. Turn on to capture new AI calls. ")}
        Use sample trips only. Ops viewers can read redacted requests and responses for 24 hours.
      </p>
      {error && <p className={s.warning} role="alert">Couldn’t confirm capture status. Reopen the request log or sign in again.</p>}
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
