import { streamChat } from "@/lib/chat-service";
import { buildPlan, PlanningError, planRequest } from "@/lib/plan-service";

const maxBytes = 28_000;
const noStore = { "Cache-Control": "no-store" };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers: noStore });

// Anonymous endpoint. Bound calls per replica even if client headers are forged.
// The deployment's Azure quota caps throughput across all replicas.
let minute = -1;
let hourly = 0;
let total = 0;
const clients = new Map<string, number>();
function admit(request: Request) {
  const now = Math.floor(Date.now() / 60000);
  if (now !== minute) {
    if (Math.floor(now / 60) !== Math.floor(minute / 60)) hourly = 0;
    minute = now;
    total = 0;
    clients.clear();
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
  if (!request.body || Number(request.headers.get("content-length")) > maxBytes) return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > maxBytes) {
      await reader.cancel();
      return null;
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  return JSON.parse(new TextDecoder().decode(bytes.subarray(0, offset)));
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
      (origin && URL.parse(origin)?.host !== request.headers.get("host"))) {
    return fail("Open Travel Pages to use the planner.", 403);
  }
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return fail("Send JSON.", 415);
  const data = planRequest.safeParse(await readBody(request).catch(() => null));
  if (!data.success) return fail("Check the message and itinerary. Planning supports up to 60 stops across 31 days.", 400);
  if (!admit(request)) return fail("Planning limit reached. Please try again later.", 429);
  try {
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(40_000)]);
    if (data.data.task === "chat") return await streamChat(data.data, signal);
    return Response.json(await buildPlan(data.data, signal), { headers: noStore });
  } catch (error) {
    if (error instanceof PlanningError) return fail(error.message, 422);
    return fail("The planner couldn’t finish. Your itinerary is unchanged. Please try again.", 502);
  }
}
