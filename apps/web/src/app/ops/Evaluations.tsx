import { useState } from "react";
import type { OpsSnapshot } from "@itinerary/schema";
import { ArrowUpRight, CircleCheck, CircleX, Clock3 } from "lucide-react";
import { checks, elapsed, scenarios, time, type Check, type Run } from "./metrics";
import { EvaluationCalls } from "./ModelCalls";
import s from "./ops.module.css";

type Cases = Run["cases"];
function score(cases: Cases) {
  return cases.filter(c => c.pass).length + " / " + cases.length;
}
function group(run?: Run) {
  const memory: Cases = [], planning: Cases = [];
  for (const item of run?.cases ?? []) {
    (item.scenario.startsWith("memory_") ? memory : planning).push(item);
  }
  return { memory, planning };
}
const state = { passed: "Passed", unavailable: "Unavailable", mismatch: "Mismatch" };
function Result({ result }: { result: Run["cases"][number]["result"] }) {
  const Icon = result === "passed" ? CircleCheck : result === "unavailable" ? Clock3 : CircleX;
  return <span className={result === "passed" ? s.good : s.bad}><Icon size={15} /> {state[result]}</span>;
}

export function Latest({ runs, open }: { runs: Run[]; open: () => void }) {
  const latest = runs[0];
  const { memory, planning } = group(latest);
  return <div className={s.panel}>
    <div className={s.heading}><h2>Latest AI evaluation</h2>
      <button onClick={open}>Inspect <ArrowUpRight size={15} /></button>
    </div>
    {latest ? <>
      <p className={s.note}>{score(latest.cases)} passed · {time(latest.at, true)}</p>
      <div className={s.latest}>
        {!!memory.length && <div><span>Trip memory</span>
          <span className={memory.every(c => c.pass) ? s.good : s.bad}>{score(memory)} passed</span></div>}
        {planning.map(c => <div key={c.scenario}><span>{scenarios[c.scenario][0]}</span><Result result={c.result} /></div>)}
      </div>
    </> : <p className={s.empty}>No test runs recorded in the last 14 days.</p>}
  </div>;
}

function CaseList({ cases, previous }: { cases: Cases; previous?: Run }) {
  return cases.map(c => {
    const old = previous?.cases.find(p => p.scenario === c.scenario);
    const [name, expectation] = scenarios[c.scenario];
    return <div className={s.case} key={c.scenario}>
      <div><h3>{name}</h3><p className={s.note}>{expectation}</p></div>
      <div><Result result={c.result} />
        {old && old.result !== c.result && <small>Was {state[old.result].toLowerCase()}</small>}</div>
      <span>{elapsed(c.durationMs)}</span>
      {c.traceId && <EvaluationCalls key={c.traceId} traceId={c.traceId} name={name} />}
    </div>;
  });
}

export function Evaluations({ data, inspect }: { data: OpsSnapshot; inspect: (check: Check) => void }) {
  const [id, setId] = useState("");
  const { runs, events } = data;
  const selected = runs.find(r => r.id === id) ?? runs[0];
  const previous = runs[runs.indexOf(selected) + 1];
  const { memory, planning } = group(selected);
  const totals = new Map<Check, number[]>();
  for (const event of events) for (const g of event.evaluations) {
    const pair = totals.get(g.check) ?? [0, 0];
    pair[0] += Number(g.pass);
    pair[1]++;
    totals.set(g.check, pair);
  }
  return <div className={s.section}>
    <div className={s.heading}>
      <h2>Travelbot test cases</h2>
      {selected && <select aria-label="Evaluation run" value={selected.id} onChange={e => setId(e.target.value)}>
        {runs.map(run => <option key={run.id} value={run.id}>{time(run.at, true)} · {run.version}</option>)}
      </select>}
    </div>
    <p className={s.note}>Operator-run tests use fictional trips and the deployed AI. Results stay separate from customer traffic for 14 days. Model details are available for 24 hours.</p>
    {selected ? <>
      <div className={s.summary}>
        <strong>{score(selected.cases)} passed</strong>
        {previous && <span>Previous run · {score(previous.cases)} passed on {previous.version}</span>}
      </div>
      {!!memory.length && <>
        <div className={s.heading + " " + s.sub}><h2>Trip memory</h2><small>{score(memory)} passed</small></div>
        <CaseList cases={memory} previous={previous} />
        {!!planning.length && <h2 className={s.sub}>Planning and tools</h2>}
      </>}
      <CaseList cases={planning} previous={previous} />
    </> : <p className={s.empty}>No evaluation runs yet.</p>}
    <h2 className={s.sub}>Checks on actual requests</h2>
    <p className={s.note}>Each row counts requests where the rule applies. One failed day fails that rule for the batch. A pass only covers the stated condition.</p>
    {!totals.size ? <p className={s.empty}>No applicable requests in this window.</p> :
      [...totals].sort((a,b) => (b[1][1] - b[1][0]) - (a[1][1] - a[1][0])).map(([key, [pass, total]]) =>
        <div className={s.rule} key={key}><span>{checks[key]}</span>
          <span>{pass} / {total} passed</span>
          {pass < total && <button onClick={() => inspect(key)}>View {total - pass} failed <ArrowUpRight size={15} /></button>}
        </div>)}
  </div>;
}
