import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID, timingSafeEqual } from "node:crypto";
import type { OpsDetails, OpsEvent } from "@itinerary/schema";
import { observeOutput, finishChecks } from "./ops-checks.ts";
import { afterResponse } from "./ops-sink.ts";
import { captureEnabled } from "./ops-access.ts";
import { standaloneSearch, modelRequest, modelResponse, withWebAnswer } from "./model-excerpts.ts";

type Kind = OpsEvent["spans"][number]["kind"];
type Issue = OpsEvent["issue"];
type Trace = {
  event: OpsEvent;
  input: unknown;
  start: number;
  details?: OpsDetails;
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
  if (process.env.NODE_ENV === "test" || !process.env.OPS_TOKEN) return handle();
  const evaluation = !!synthetic(request);
  const eligible = task !== "booking" && task !== "places" && task !== "play";
  if (evaluation && !eligible) return handle();
  const event: OpsEvent = {
    id: randomUUID(), task, outcome: "ok", status: 500, durationMs: 0,
    modelCalls: 0, mapsCalls: 0, tools: 0, days: 0, stops: 0, pins: 0, legs: 0, routed: 0,
    repairs: 0, adjusted: 0, conflicts: 0, savedMinutes: 0, proposal: false, issue: "none",
    spans: [], evaluations: [],
  };
  const trace: Trace = { event, input, start: performance.now() };
  if (eligible && (evaluation || captureEnabled(request.headers.get("cookie") ?? undefined))) {
    trace.details = { id: event.id, source: evaluation ? "evaluation" : "operator", calls: [] };
  }
  const signal = request.signal;
  let streaming = false;
  afterResponse(async sink => {
    trace.closed = true;
    if (event.status === 429 && !recordRejection()) return;
    event.durationMs = elapsed(trace.start);
    event.issue = classify(trace, streaming, signal);
    event.outcome = event.issue === "none" ? "ok" : event.issue === "quota" ? "limited"
      : event.issue === "validation" ? "invalid" : event.issue === "cancelled" ? "cancelled" : "failed";
    try {
      if (!evaluation) finishChecks(event, trace.input);
      trace.input = undefined;
      // Evaluation calls can be inspected from their case, but never enter
      // the production request log or influence latency metrics.
      await Promise.all([
        !evaluation && sink.event(event),
        trace.details?.calls.length && sink.details(trace.details),
      ]);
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
  if (!evaluation || event.modelCalls) response.headers.set("x-trace-id", event.id);
  return response;
}

// Observe the decoded outputs at their existing send points. No tee, buffering,
// second reader, or copies of messages in the persisted event.
export function traceOutput<T extends object>(output: T): T {
  const trace = traces.getStore();
  if (trace && !trace.closed) {
    if ("type" in output && (output.type === "done" || output.type === "error")) trace.terminal ??= output.type;
    try { observeOutput(trace.event, trace.input, output); } catch { console.warn("ops.check_failed"); }
    // The signed evaluation CLI grades model-call counts at stream completion.
    // The detail store writes later, so the CLI cannot rely on a second read.
    if (trace.details?.source === "evaluation" && trace.event.task === "chat" &&
        "type" in output && output.type === "done") {
      return { ...output, modelCalls: trace.event.modelCalls };
    }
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

export function countModelRepair() {
  const trace = traces.getStore();
  if (trace && !trace.closed) trace.event.repairs++;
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
  const item: OpsEvent["spans"][number] = { kind, startMs, durationMs: 0, ok: false };
  if (kind === "model" && trace.details) {
    item.call = event.modelCalls;
    if (trace.details.source === "operator") event.capture = "operator";
    // Maps can fill the timeline during a draft. Retain later repairs too.
    if (event.spans.length === 64) {
      const replace = event.spans.findLastIndex(span => span.kind !== "model");
      if (replace >= 0) event.spans.splice(replace, 1);
    }
  }
  // Large map previews can involve hundreds of calls. Keep exact totals
  // and at most 64 spans, in start order even for overlapping work.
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

// Several hosted actions may run inside the same model request. The span
// starts on the first native search event and ends at citation validation.
export function startWebLookup() {
  const end = span("web");
  const trace = traces.getStore();
  const call = trace?.details?.calls.at(-1);
  return (outcome: NonNullable<OpsEvent["webOutcome"]>, answer?: string) => {
    // A completed lookup can still fail the independent citation check.
    const answered = outcome === "cited" || outcome === "uncited";
    end(answered || outcome === "continued" || outcome === "empty" || outcome === "placeholder");
    if (!trace || trace.closed) return;
    trace.event.webOutcome = outcome;
    if (!call || call.status !== "completed") return;
    try {
      const reply = withWebAnswer(call.response, answered ? answer : undefined);
      call.response = reply.text;
      if (reply.truncated) call.truncated = true;
    } catch { call.response = '{"status":"unavailable"}'; }
  };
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

// A stream and several repairs can overlap. Each stream owns its own
// completion callback. Its position in the timeline is assigned at start.
type Call = OpsDetails["calls"][number];
type AzureResult = {
  status?: string; model?: string; output_text?: string;
  usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } };
};
type ModelRead = {
  end: (ok: boolean, status?: number, result?: AzureResult) => void;
  text?: string;
};

const modelStreams = new WeakMap<ReadableStream<Uint8Array>, ModelRead>();
const count = (n?: number) => Number.isSafeInteger(n) && n! >= 0 ? n : undefined;
const modelName = (model?: string) => typeof model === "string" && /^[a-zA-Z0-9._-]{1,160}$/.test(model) ? model : undefined;

function beginCapture(trace: Trace, payload: { model: string }) {
  if (!trace.details || trace.details.calls.length >= 8) return;
  try {
    const request = modelRequest(payload);
    const call: Call = {
      index: trace.event.modelCalls, model: modelName(payload.model) ?? "Azure AI",
      status: "incomplete", durationMs: 0, request: request.text, response: '{"status":"incomplete"}',
      ...(request.truncated && { truncated: true }),
    };
    trace.details.calls.push(call);
    return call;
  } catch { /* Never let a malformed excerpt interrupt the model request. */ }
}

export async function traceModel(signal: AbortSignal, payload: { model: string }, send: () => Promise<Response>) {
  const trace = traces.getStore();
  if (!trace || trace.closed) return send();
  const finish = span("model", signal);
  const started = performance.now();
  const call = beginCapture(trace, payload);
  const standalone = !!call && standaloneSearch(payload);
  const read: ModelRead = {
    text: call ? "" : undefined,
    end(ok, status, result) {
      finish(ok, status);
      if (trace.closed || !call) return;
      call.durationMs = elapsed(started);
      call.status = ok ? "completed" : result?.status === "incomplete" || signal.aborted ? "incomplete" : "failed";
      call.model = modelName(result?.model) ?? call.model;
      call.inputTokens = count(result?.usage?.input_tokens);
      call.outputTokens = count(result?.usage?.output_tokens);
      call.cachedTokens = count(result?.usage?.input_tokens_details?.cached_tokens);
      try {
        // Only the final provider output or its decoded text deltas are
        // eligible. Provider errors, partial output and headers stay private.
        const reply = modelResponse(ok
          ? { ...result, output_text: result?.output_text ?? (read.text || undefined) }
          : { status: call.status }, standalone);
        call.response = reply.text;
        if (reply.truncated) call.truncated = true;
      } catch { call.response = '{"status":"unavailable"}'; }
    },
  };
  try {
    const response = await send();
    if (!response.ok || !response.body) read.end(false, response.status);
    else modelStreams.set(response.body, read);
    return response;
  } catch (error) {
    read.end(false);
    throw error;
  }
}

// Some streamed completions include just the final status. Keep the visible
// text as a bounded fallback only while an opted-in call is in progress.
export function modelDelta(body: ReadableStream<Uint8Array>, delta: unknown) {
  const read = modelStreams.get(body);
  if (read?.text !== undefined && typeof delta === "string") {
    read.text = read.text.length + delta.length <= 48_000 ? read.text + delta : undefined;
  }
}

export function finishModel(body: ReadableStream<Uint8Array> | null, ok: boolean, status?: number, result?: AzureResult) {
  if (!body) return;
  modelStreams.get(body)?.end(ok, status, result);
  modelStreams.delete(body);
}

export async function modelJson(response: Response) {
  try {
    const data = await response.json();
    finishModel(response.body, data?.status === "completed", undefined, data);
    return data;
  } catch (error) {
    finishModel(response.body, false);
    throw error;
  }
}
