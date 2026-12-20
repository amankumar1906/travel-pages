import { useState } from "react";
import type { OpsSnapshot } from "@itinerary/schema";
import { ArrowUpRight, CircleCheck, CircleX, Clock3 } from "lucide-react";
import { checks, elapsed, scenarios, time, type Check, type Run } from "./metrics";
import s from "./ops.module.css";

function score(run: Run) {
  return run.cases.filter(c => c.pass).length + " / " + run.cases.length;
}
const state = { passed: "Passed", unavailable: "Unavailable", mismatch: "Mismatch" };
function Result({ result }: { result: Run["cases"][number]["result"] }) {
  const Icon = result === "passed" ? CircleCheck : result === "unavailable" ? Clock3 : CircleX;
  return <span className={result === "passed" ? s.good : s.bad}><Icon size={15} /> {state[result]}</span>;
}

export function Latest({ runs, open }: { runs: Run[]; open: () => void }) {
  const latest = runs[0];
  return <div className={s.panel}>
    <div className={s.heading}><h2>Latest AI evaluation</h2>
      <button onClick={open}>Inspect <ArrowUpRight size={15} /></button>
    </div>
    {latest ? <>
      <p className={s.note}>{score(latest)} passed · {time(latest.at, true)}</p>
      <div className={s.latest}>
        {latest.cases.map(c => <div key={c.scenario}><span>{scenarios[c.scenario][0]}</span><Result result={c.result} /></div>)}
      </div>
    </> : <p className={s.empty}>No test runs recorded in the last 14 days.</p>}
  </div>;
}

export function Evaluations({ data, inspect }: { data: OpsSnapshot; inspect: (check: Check) => void }) {
  const [id, setId] = useState("");
  const { runs, events } = data;
  const selected = runs.find(r => r.id === id) ?? runs[0];
  const previous = runs[runs.indexOf(selected) + 1];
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
    <p className={s.note}>Operator-run tests use fictional trips and the deployed AI. Runs are kept for 14 days, separate from customer traffic.</p>
    {selected ? <>
      <div className={s.summary}>
        <strong>{score(selected)} passed</strong>
        {previous && <span>Previous run · {score(previous)} passed on {previous.version}</span>}
      </div>
      {selected.cases.map(c => {
        const old = previous?.cases.find(p => p.scenario === c.scenario);
        const [name, expectation] = scenarios[c.scenario];
        return <div className={s.case} key={c.scenario}>
          <div><h3>{name}</h3><p className={s.note}>{expectation}</p></div>
          <div><Result result={c.result} />
            {old && old.result !== c.result && <small>Was {state[old.result].toLowerCase()}</small>}</div>
          <span>{elapsed(c.durationMs)}</span>
        </div>;
      })}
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
