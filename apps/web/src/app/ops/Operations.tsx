import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, KeyRound, LogOut, RefreshCw } from "lucide-react";
import type { OpsSnapshot } from "@itinerary/schema";
import { Wordmark } from "@/components/Wordmark";
import { Evaluations, Latest } from "./Evaluations";
import { Log } from "./Log";
import { count, elapsed, histogram, summarize, time, type Check } from "./metrics";
import s from "./ops.module.css";

const pages = ["Overview", "Evaluations", "Request log"] as const;
type Tab = typeof pages[number];
type Hours = OpsSnapshot["hours"];

function Traffic({ data }: { data: OpsSnapshot }) {
  const bins = histogram(data);
  const max = Math.max(1, ...bins.map(b => b.total));
  const failed = bins.reduce((acc, b) => acc + b.failed, 0);
  return <div className={s.panel}>
    <div className={s.heading}><h2>Request activity</h2><small>{data.hours === 1 ? "5 min" : data.hours === 24 ? "Hourly" : "6 hours"}</small></div>
    <p className={s.note}>{data.events.length ? <>{failed} incomplete · {data.events.length - failed} completed</> : "No requests in this window."}</p>
    <div className={s.plot} aria-label="Request volume">
      {bins.map(b => <div key={b.start} title={time(new Date(b.start).toISOString(), true) + " · " +
        count(b.total, "request") + ", " + b.failed + " incomplete"}>
        {!!b.total && <div style={{ height: b.total / max * 100 + "%" }}>
          {!!b.failed && <i style={{ height: b.failed / b.total * 100 + "%" }} />}
        </div>}
      </div>)}
    </div>
    <div className={s.axis}><span>{data.hours === 1 ? "1 hour" : data.hours === 24 ? "24 hours" : "7 days"} ago</span>
      <span>Snapshot</span></div>
  </div>;
}

function Summary({ data }: { data: OpsSnapshot }) {
  const { p95, completed, stops, pins, days, repairs, legs, routed } = summarize(data.events);
  const items = [
    ["Completed", completed + " / " + data.events.length, "All logged requests"],
    ["95th percentile", p95 === undefined ? "—" : elapsed(p95), "Completed requests"],
    ["Pinned stops", stops ? pins + " / " + stops : "—", "Generated days only"],
    ["Measured routes", legs ? routed + " / " + legs : "—", "Between planned stops"],
  ];
  return <>
    <dl className={s.stats}>{items.map(([label, value, caption]) => <div key={label}>
      <dt>{label}</dt><dd>{value}</dd><dd>{caption}</dd>
    </div>)}</dl>
    {(days > 0 || repairs > 0) && <p className={s.note}>{count(days, "day")} returned · {count(repairs, "repair attempt")}</p>}
    {data.truncated && <p className={s.warning}>All metrics use only the latest 500 requests. Choose a shorter time window to see finer detail.</p>}
  </>;
}

function Dashboard({ data }: { data: OpsSnapshot }) {
  const [tab, setTab] = useState<Tab>("Overview");
  const [rule, setRule] = useState<Check>();
  function open(page: Tab, check?: Check) {
    setRule(check);
    setTab(page);
  }
  return <>
    <nav aria-label="Operations" className={s.nav}>
      {pages.map(page => <button key={page} aria-current={tab === page ? "page" : undefined}
        onClick={() => open(page)}>{page}</button>)}
    </nav>
    {tab === "Overview" && <>
      <Summary data={data} />
      <div className={s.split}>
        <Traffic data={data} />
        <Latest runs={data.runs} open={() => open("Evaluations")} />
      </div>
      <div className={s.heading}><h2>Recent requests</h2>
        <button onClick={() => open("Request log")}>View log <ArrowUpRight size={15} /></button></div>
      <Log events={data.events} preview />
    </>}
    {tab === "Evaluations" && <Evaluations data={data} inspect={check => open("Request log", check)} />}
    {tab === "Request log" && <Log events={data.events} check={rule} clear={() => setRule(undefined)} />}
    <footer className={s.foot}>Times are local. Only evaluations and browsers with capture enabled save model text. Booking requests are excluded.</footer>
  </>;
}

async function snapshot(hours: Hours, signal: AbortSignal): Promise<OpsSnapshot | null> {
  const result = await fetch("/api/ops?hours=" + hours, { signal, cache: "no-store" });
  if (result.status === 401) return null;
  if (!result.ok) throw new Error();
  return result.json();
}

export default function Operations() {
  const [data, setData] = useState<OpsSnapshot>();
  const [busy, setBusy] = useState(true);
  const [auth, setAuth] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);

  function receive(result: OpsSnapshot | null) {
    setData(result ?? undefined);
    setAuth(!result);
    setBusy(false);
  }
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    snapshot(24, controller.signal).then(result => {
      if (!controller.signal.aborted) receive(result);
    }).catch(() => {
      if (!controller.signal.aborted) {
        setError("Couldn’t load operations. Refresh to try again.");
        setBusy(false);
      }
    });
    return () => request.current?.abort();
  }, []);

  async function load(hours: Hours, action = "GET", key?: string) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    const signal = controller.signal;
    try {
      if (action !== "GET") {
        const session = await fetch("/api/ops", { method: action, signal, redirect: "error",
          headers: key ? { Authorization: "Bearer " + key } : {} });
        if (action === "DELETE") {
          if (!session.ok) throw new Error();
          receive(null);
          return;
        }
        if (session.status === 401) {
          setError("That access key didn’t work. Try again.");
          return;
        }
        if (!session.ok) throw new Error();
      }
      const result = await snapshot(hours, signal);
      if (!signal.aborted) receive(result);
    } catch {
      if (!signal.aborted) setError(action === "DELETE" ? "Sign out failed. Please try again."
        : "Couldn’t load operations. Refresh to try again.");
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  return <main className={s.wrap}>
    <header className={s.header}>
      <Wordmark />
      {data && <button disabled={busy} onClick={() => void load(24, "DELETE")}><LogOut size={15} /> Sign out</button>}
    </header>
    {auth ? <form method="post" className={s.login} onSubmit={event => {
      event.preventDefault();
      const key = String(new FormData(event.currentTarget).get("key")).trim();
      if (key) void load(24, "POST", key);
    }}>
      <KeyRound size={26} aria-hidden />
      <h1>Operations</h1>
      <p>Eligible AI calls are captured by default, even when this dashboard is closed. Use sample trips only. You can turn capture off for this browser in the request log.</p>
      <label className="field"><span className="label">Access key</span>
        <input className="input" type="password" name="key" autoComplete="current-password" required /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Opening…" : "Open dashboard"}</button>
    </form> : <>
      <div className={s.title}>
        <div><h1>Operations</h1>
          <p className={s.note} role="status">{busy ? "Loading snapshot…" :
            data ? "Updated " + time(data.asOf, true) : "Snapshot unavailable"}</p></div>
        <div className={s.actions}>
          <select aria-label="Request window" value={data?.hours ?? 24} disabled={busy}
            onChange={e => void load(Number(e.target.value) as Hours)}>
            <option value={1}>Last hour</option><option value={24}>Last 24 hours</option><option value={168}>Last 7 days</option>
          </select>
          <button className="btn btn-primary" disabled={busy} onClick={() => void load(data?.hours ?? 24)}>
            <RefreshCw size={15} /> Refresh</button>
        </div>
      </div>
      {error && <p role="alert" className="error">{error} {data && "Showing the last snapshot."}</p>}
      {data && <Dashboard data={data} />}
    </>}
  </main>;
}
