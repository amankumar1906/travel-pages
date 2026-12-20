import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import type { OpsEvent } from "@itinerary/schema";
import { observeOutput, finishChecks } from "./ops-checks";
import { recordOps } from "./ops-sink";

type Kind = OpsEvent["spans"][number]["kind"];
type Issue = OpsEvent["issue"];
type Trace = {
  event: OpsEvent;
  input: unknown;
  start: number;
  terminal?: "done" | "error" | "cancelled";
  failure?: Issue;
  closed?: boolean;
};

const traces = new AsyncLocalStorage<Trace>();
const elapsed = (start: number) => Math.max(0, Math.round(performance.now() - start));

export function synthetic(request: Request) {
  const token = process.env.OPS_TOKEN;
  const value = request.headers.get("x-ops-synthetic");
  return token && value && Buffer.byteLength(token) === Buffer.byteLength(value)
    && timingSafeEqual(Buffer.from(token), Buffer.from(value));
}

// A caller over the anonymous request budget can't generate unlimited writes.
let minute = -1;
let rejections = 0;
function recordRejection() {
  const now = Math.floor(Date.now() / 60_000);
  if (minute !== now) { minute = now; rejections = 0; }
  return ++rejections <= 12;
}

function classify(trace: Trace, streaming: boolean, signal: AbortSignal): Issue {
  const { event, terminal, failure } = trace;
  // A failed stream still has HTTP 200. Keep an explicit error even if a
  // client cancels the reader immediately after consuming the last event.
  if (terminal === "error") return failure ?? "incomplete";
  if (terminal === "cancelled" || (!terminal && signal.aborted)) return "cancelled";
  if (event.status === 429) return "quota";
  if (event.status === 422) return failure ?? "incomplete";
  if (event.status >= 500) return failure ?? (event.status === 500 ? "internal" : "upstream");
  if (event.status >= 400) return "validation";
  if (streaming && !terminal) return failure ?? "incomplete";
  return "none";
}

/** Start only after request validation. The callback runs after streaming ends,
 * so storage latency cannot delay the first token or the final itinerary. */
export async function traceRequest(request: Request, task: OpsEvent["task"], input: unknown,
  handle: () => Promise<Response>) {
  if (process.env.NODE_ENV === "test" || !process.env.OPS_TOKEN || synthetic(request)) return handle();
  const event: OpsEvent = {
    id: randomUUID(), task, outcome: "ok", status: 500, durationMs: 0,
    modelCalls: 0, mapsCalls: 0, tools: 0, days: 0, stops: 0, pins: 0, legs: 0, routed: 0,
    repairs: 0, adjusted: 0, conflicts: 0, savedMinutes: 0, proposal: false, issue: "none",
    spans: [], evaluations: [],
  };
  const trace: Trace = { event, input, start: performance.now() };
  const signal = request.signal;
  let streaming = false;
  after(async () => {
    trace.closed = true;
    if (event.status === 429 && !recordRejection()) return;
    event.durationMs = elapsed(trace.start);
    event.issue = classify(trace, streaming, signal);
    event.outcome = event.issue === "none" ? "ok" : event.issue === "quota" ? "limited"
      : event.issue === "validation" ? "invalid" : event.issue === "cancelled" ? "cancelled" : "failed";
    try {
      finishChecks(event, trace.input);
      trace.input = undefined;
      await recordOps(event);
    } catch {
      // Never log an exception that might contain an input or provider URL.
      console.warn("ops.write_failed");
    }
  });
  const response = await traces.run(trace, () => {
    // A disconnected client can abort an upstream fetch before the reader
    // cancels. The stream may report an error in response to that abort.
    traceCancellation(signal);
    return handle();
  });
  event.status = response.status;
  streaming = response.headers.get("content-type")?.includes("application/x-ndjson") ?? false;
  response.headers.set("x-trace-id", event.id);
  return response;
}

// Observe the decoded outputs at their existing send points. No tee, buffering,
// second reader, or copies of messages in the persisted event.
export function traceOutput<T extends object>(output: T): T {
  const trace = traces.getStore();
  if (trace && !trace.closed) {
    if ("type" in output && (output.type === "done" || output.type === "error")) trace.terminal ??= output.type;
    try { observeOutput(trace.event, trace.input, output); } catch { console.warn("ops.check_failed"); }
  }
  return output;
}

export function traceCancellation(signal: AbortSignal) {
  const trace = traces.getStore();
  if (!trace) return;
  const cancel = () => { trace.terminal ??= "cancelled"; };
  if (signal.aborted) cancel();
  else signal.addEventListener("abort", cancel, { once: true });
}

export function traceContext(counts: Pick<OpsEvent, "historyEntries" | "historyTokens" | "foldedTurns" | "memoryUsed">) {
  const trace = traces.getStore();
  if (trace && !trace.closed) Object.assign(trace.event, counts);
}

export function countLookup() {
  const trace = traces.getStore();
  if (trace && !trace.closed) trace.event.tools++;
}

function span(kind: Kind, signal?: AbortSignal) {
  const trace = traces.getStore();
  if (!trace || trace.closed) return () => {};
  const { event } = trace;
  if (kind === "model") event.modelCalls++;
  else if (signal) event.mapsCalls++;
  const startMs = elapsed(trace.start);
  const item = { kind, startMs, durationMs: 0, ok: false };
  // Large map previews can involve hundreds of calls. Keep exact totals
  // and only the first 64 spans, in start order even for overlapping work.
  if (event.spans.length < 64) event.spans.push(item);
  return (ok: boolean, status?: number) => {
    if (trace.closed) return;
    item.durationMs = elapsed(trace.start) - startMs;
    item.ok = ok;
    if (!ok && signal) {
      if (status === 429) trace.failure = "quota";
      else if (signal.reason?.name === "TimeoutError") trace.failure = "timeout";
      else trace.failure ??= "upstream";
    }
  };
}

export function startMapCall(path: string, signal: AbortSignal) {
  return span(path.startsWith("weather/") ? "weather" : path.startsWith("route/") ? "route"
    : path === "geocode" || path.startsWith("search/") ? "place" : "maps", signal);
}

export async function traceStep<T>(kind: "repair" | "verify" | "proposal" | "memory", work: () => Promise<T>) {
  const end = span(kind);
  try {
    const result = await work();
    end((kind !== "repair" && kind !== "memory") || !!result);
    return result;
  } catch (error) {
    end(false);
    throw error;
  }
}

// Correlate each Azure response with its own timer. A draft can have a
// streaming model response and multiple JSON repairs in flight together.
type End = (ok: boolean, status?: number) => void;
const modelStreams = new WeakMap<ReadableStream<Uint8Array>, End>();
export async function traceModel(signal: AbortSignal, send: () => Promise<Response>) {
  if (!traces.getStore()) return send();
  const end = span("model", signal);
  try {
    const response = await send();
    if (!response.ok || !response.body) end(false, response.status);
    else modelStreams.set(response.body, end);
    return response;
  } catch (error) {
    end(false);
    throw error;
  }
}

export function finishModel(body: ReadableStream<Uint8Array> | null, ok: boolean, status?: number) {
  if (!body) return;
  modelStreams.get(body)?.(ok, status);
  modelStreams.delete(body);
}

export async function modelJson(response: Response) {
  try {
    const data = await response.json();
    finishModel(response.body, data?.status === "completed");
    return data;
  } catch (error) {
    finishModel(response.body, false);
    throw error;
  }
}
