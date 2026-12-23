import { synthetic, traceOutput, traceRequest } from "../ops/ops-trace.ts";
import { z } from "zod";
import { EVAL_CASE_COUNT, MAX_DRAFT_DAYS } from "@itinerary/schema";
import { briefInput, draftInput } from "@itinerary/shared/draft";
import { prepareBrief, streamDraft } from "../planning/draft-service.ts";
import { streamChat } from "../planning/chat-service.ts";
import { MAX_CHAT_IMAGE_CHARS } from "@itinerary/shared/chat";
import { buildPlan, PlanningError, planRequest } from "../planning/plan-service.ts";
import { countStops, maxPinBytes, pinBytes, TOOL_LIMITS, tripCapacity } from "@itinerary/shared/trip-tool-limits";

const plannerInput = z.union([planRequest, briefInput, draftInput]);
const maxTextBytes = TOOL_LIMITS.planBytes;
const tooLarge = Symbol();
// Saved exchanges have an independent transport limit. They are packed
// server-side, and the serialized archive is never sent to the chat model.
const maxThreadBytes = 160_000;
export const maxBytes = maxThreadBytes + 32 + maxTextBytes + maxPinBytes + MAX_CHAT_IMAGE_CHARS + ',"image":""'.length;
const noStore = { "Cache-Control": "no-store" };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers: noStore });

// Anonymous endpoint. Bound calls per replica even if client headers are forged.
// The deployment's Azure quota caps throughput across all replicas.
let minute = -1;
let hourly = 0;
let total = 0;
let evaluationCount = 0;
const clients = new Map<string, number>();
function admit(request: Request) {
  const now = Math.floor(Date.now() / 60000);
  if (now !== minute) {
    if (Math.floor(now / 60) !== Math.floor(minute / 60)) hourly = 0;
    minute = now;
    total = 0;
    evaluationCount = 0;
    clients.clear();
  }
  // Keep the signed-in operator’s evaluation run separate from user traffic.
  if (synthetic(request)) {
    if (evaluationCount >= EVAL_CASE_COUNT || hourly >= 120) return false;
    evaluationCount++;
    hourly++;
    return true;
  }
  const ip = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() ?? "local";
  const count = clients.get(ip) ?? 0;
  if (count >= 8 || total >= 24 || hourly >= 120) return false;
  clients.set(ip, count + 1);
  hourly++;
  total++;
  return true;
}

async function readBody(request: Request) {
  if (!request.body) return null;
  if (Number(request.headers.get("content-length")) > maxBytes) return tooLarge;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > maxBytes) {
      await reader.cancel();
      return tooLarge;
    }
    text += decoder.decode(value, { stream: true });
    offset += value.length;
  }
  const data = JSON.parse(text + decoder.decode());
  if (data?.task === "chat" && data.threadContext !== undefined) {
    const size = Buffer.byteLength(JSON.stringify(data.threadContext));
    if (size > maxThreadBytes) return tooLarge;
    offset -= size + ',"threadContext":'.length;
  }
  // Attachments and validated pins have separate budgets from model context.
  if (offset > maxTextBytes && data?.task === "chat") {
    const key = typeof data.image === "string" ? "image" : "bookingText";
    if (typeof data[key] === "string") {
      offset -= Buffer.byteLength(JSON.stringify({ [key]: data[key] })) - 1; // comma in place of braces
    }
  }
  return offset > maxTextBytes + maxPinBytes ? tooLarge : { value: data, bytes: offset };
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
      (origin && URL.parse(origin)?.host !== request.headers.get("host"))) {
    return fail("Open Travel Pages to use the planner.", 403);
  }
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return fail("Send JSON.", 415);
  const payload = await readBody(request).catch(() => null);
  const oversized = "The request is too large. Shorten long addresses or messages, or use a smaller attachment.";
  if (payload === tooLarge) return fail(oversized, 400);
  const body = payload?.value;
  const data = plannerInput.safeParse(body);
  if (!data.success) {
    if (body?.task === "chat" || body?.task === "review") {
      const { days } = body;
      if (Array.isArray(days) && days.every(day => Array.isArray(day?.stops))) {
        const stops = countStops(days);
        if (days.length > TOOL_LIMITS.days || stops > TOOL_LIMITS.stops) {
          return fail(`This trip has ${stops} stops over ${days.length} ${days.length === 1 ? "day" : "days"}. Travelbot and AI review support ${tripCapacity}.`, 400);
        }
      }
      return fail("Check the trip dates, stops and message, then try again.", 400);
    }
    if (body?.task === "estimate") return fail("Check both stops and the travel mode.", 400);
    return fail(`Check your trip details. New AI plans support up to ${MAX_DRAFT_DAYS} days.`, 400);
  }
  if (payload && payload.bytes > maxTextBytes) {
    const extra = "days" in data.data ? pinBytes(data.data.days) : 0;
    if (payload.bytes > maxTextBytes + extra) return fail(oversized, 400);
  }
  const task = data.data.task === "chat" && (data.data.image || data.data.bookingText) ? "booking" : data.data.task;
  return traceRequest(request, task, data.data, async () => {
    if (!admit(request)) return fail("Planning limit reached. Please try again later.", 429);
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(40_000)]);
      const verify = request.headers.get("X-Verify-Draft") === "1";
      if (data.data.task === "brief") return await prepareBrief(data.data, signal, verify,
        request.headers.get("Accept") === "application/x-ndjson");
      if (data.data.task === "draft") return await streamDraft(data.data, signal, request.headers.get("X-Trip-Pins") === "1", verify,
        request.headers.get("X-Draft-Progress") === "parallel", request.headers.get("X-Draft-Partial-Pins") === "1");
      // Older tabs only understand text, references and completed changes.
      if (data.data.task === "chat") return await streamChat(data.data, signal,
        request.headers.get("X-Travelbot-Progress") === "1", request.headers.get("X-Travelbot-Agent") === "1",
        request.headers.get("X-Travelbot-Journeys") === "1", request.headers.get("X-Travelbot-Stays") === "1",
        request.headers.get("X-Travelbot-Web") === "1");
      return Response.json(traceOutput(await buildPlan(data.data, signal)), { headers: noStore });
    } catch (error) {
      if (error instanceof PlanningError) return fail(error.message, 422);
      return fail("The planner couldn’t finish. Your itinerary is unchanged. Please try again.", 502);
    }
  });
}
