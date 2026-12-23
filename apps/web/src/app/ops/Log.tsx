import { useState } from "react";
import type { OpsEvent } from "@itinerary/schema";
import { ChevronDown, X } from "lucide-react";
import { checks, count, elapsed, labels, needsAttention, outcomes, time, type Row, type Check } from "./metrics";
import { CaptureSwitch, ModelCalls } from "./ModelCalls";
import s from "./ops.module.css";

const issue = { none: "", validation: "Invalid request", quota: "Rate limit", upstream: "Provider error",
  incomplete: "Interrupted response", timeout: "Timeout", cancelled: "Request cancelled", internal: "Internal error" };
const spans = { model: "Azure AI", web: "Web search", maps: "Azure Maps", weather: "Weather", route: "Routing",
  place: "Location", memory: "Trip memory", repair: "Repair", verify: "Verification", proposal: "Proposal" };

const webOutcomes: Record<NonNullable<OpsEvent["webOutcome"]>, string> = {
  cited: "Web search completed with valid citations",
  uncited: "Search completed. Some or all of the reply lacked citations.",
  continued: "Search completed. Travelbot continued with another step before answering.",
  failed: "Web search failed",
  skipped: "The model skipped a required web search",
  empty: "Search completed without a usable answer",
  placeholder: "Search completed. The model returned only UNVERIFIED.",
  invalid: "The search result failed validation",
};

function Trace({ row }: { row: Row }) {
  const [call, setCall] = useState<number>();
  const stages = [...row.spans].sort((a,b) => a.startMs - b.startMs);
  const captured = row.capture === "operator" && stages.some(stage => stage.kind === "model" && stage.call);
  const scale = Math.max(row.durationMs, 1, ...stages.map(span => span.startMs + span.durationMs));
  return <div className={s.trace}>
    <p className={s.note}>HTTP {row.status} · {count(row.modelCalls, "model call")} · {count(row.mapsCalls, "Maps call")} · {count(row.tools, "chat lookup")}
      {row.webSources !== undefined && " · " + count(row.webSources, "web source")}
      {row.proposal && " · Edit proposed"}{row.issue !== "none" && " · " + issue[row.issue]}</p>
    {row.historyEntries !== undefined && <p className={s.note}>{[
      count(row.historyEntries, "history entry", "history entries"),
      row.historyTokens !== undefined && "≈" + count(row.historyTokens, "token"),
      row.memoryUsed && "Trip memory included",
      !!row.foldedTurns && count(row.foldedTurns, "turn") + " summarized",
    ].filter(Boolean).join(" · ")}</p>}
    {(row.days > 0 || row.legs > 0 || row.repairs > 0) && <p className={s.note}>{[
      row.days > 0 && count(row.days, "day"),
      row.stops > 0 && row.pins + " of " + count(row.stops, "stop") + " pinned",
      row.legs > 0 && row.routed + " of " + count(row.legs, "journey") + " measured",
      (row.task === "draft" || row.repairs > 0) && count(row.repairs, "repair attempt"),
      row.task === "draft" && count(row.adjusted, "day") + " adjusted",
      row.task === "draft" && count(row.conflicts, "conflict"),
      row.savedMinutes > 0 && count(row.savedMinutes, "minute") + " saved",
    ].filter(Boolean).join(" · ")}</p>}
    {row.webOutcome === "continued" && <p className={s.note}>{webOutcomes.continued}</p>}
    {row.evaluations.map(g => <div key={g.check} className={s.grade}>
      <span className={g.pass ? s.good : s.bad}>{g.pass ? "Pass" : "Fail"}</span>{" "}
      {g.check === "sources" && row.webOutcome && row.webOutcome !== "continued" ? webOutcomes[row.webOutcome] : checks[g.check]}</div>)}
    {!!stages.length && <div className={s.timeline}>
      <h3>Request timeline</h3>
      <p className={s.note}>Overlapping bars ran at the same time. Model timing includes reading the response.
        {captured && " Open an Azure AI call to inspect its request and response."}</p>
      {stages.map(({ kind, startMs, durationMs, ok, call: number }, i) => {
        if (kind === "web" && row.webOutcome === "skipped") return null;
        const inspect = captured && kind === "model" && number !== undefined;
        const bar = <span className={s.track} title={"Started at " + elapsed(startMs)}>
          <i data-ok={ok} style={{ left: 100 * startMs / scale + "%", width: 100 * durationMs / scale + "%" }} />
        </span>;
        return inspect ? <button className={s.stage} key={i} aria-expanded={call === number}
          aria-label={"Azure AI call " + number + (ok ? "" : ", failed") + ", " + elapsed(durationMs)}
          onClick={() => setCall(call === number ? undefined : number)}>
          <span>Azure AI · {number} <ChevronDown size={14} /></span>
          {bar}
          <span>{elapsed(durationMs)}</span>
        </button> : <div key={i} className={s.stage}>
          <span>{kind === "web" && !ok && row.webOutcome !== "failed"
            ? "Web check" : spans[kind] + (ok ? "" : " · Failed")}</span>
          {bar}
          <span>{elapsed(durationMs)}</span>
        </div>;
      })}
      {call !== undefined && <ModelCalls traceId={row.id} index={call} />}
      {!captured && row.modelCalls > 0 && <p className={s.note}>
        {row.task === "booking" ? "Booking requests and responses stay private." :
          "No model text was saved for this request. Capture applies only to new requests."}
      </p>}
      {stages.length === 64 && <p className={s.note}>Showing up to 64 steps.</p>}
    </div>}
    <code>{row.id}</code>
  </div>;
}

type Props = { events: Row[]; preview?: boolean; check?: Check; clear?: () => void };
export function Log({ events, preview, check, clear }: Props) {
  const [task, setTask] = useState("");
  const [attention, setAttention] = useState(false);
  const [limit, setLimit] = useState(20);
  const matching = events.filter(row =>
    (!task || row.task === task) && (!attention || needsAttention(row)) &&
    (!check || row.evaluations.some(result => result.check === check && !result.pass)));
  const rows = matching.slice(0, preview ? 5 : limit);
  return <section className={s.log} aria-label="Request list">
    {!preview && <CaptureSwitch />}
    {!preview && <div className={s.filters}>
      <select aria-label="Request type" value={task} onChange={e => setTask(e.target.value)}>
        <option value="">All requests</option>
        {Object.entries(labels).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select>
      <label><input type="checkbox" checked={attention} onChange={e => setAttention(e.target.checked)} /> Needs attention</label>
      {check && <button onClick={clear}>{checks[check]} <X size={14} /></button>}
      <small>{count(matching.length, "request")}</small>
    </div>}
    {!rows.length ? <p className={s.empty}>No matching requests in this window.</p> : <>
      <div className={s.columns}>
        <span>Recorded</span><span>Request</span><span>Result</span><span>Model calls</span><span>Maps calls</span><span>Duration</span>
      </div>
      {rows.map(row => <Entry key={row.id} row={row} />)}
      {!preview && matching.length > limit && <button className="btn btn-quiet" onClick={() => setLimit(x => x + 20)}>Show more</button>}
    </>}
  </section>;
}
function Entry({ row }: { row: Row }) {
  const [open, setOpen] = useState(false);
  const result: OpsEvent["outcome"] = row.outcome;
  return <div className={s.entry}>
    <button className={s.columns} aria-expanded={open} onClick={() => setOpen(!open)}>
      <time title={time(row.at, true)} dateTime={row.at}>{time(row.at)}</time><strong>{labels[row.task]}{row.capture && <small className={s.captured}>Captured</small>}</strong>
      <span className={needsAttention(row) ? s.bad : s.good}>{result === "ok" && needsAttention(row) ? "Check failed" : outcomes[result]}</span>
      <span>{row.modelCalls}</span><span>{row.mapsCalls}</span><span>{elapsed(row.durationMs)}</span>
      <ChevronDown size={16} />
    </button>
    {open && <Trace row={row} />}
  </div>;
}
