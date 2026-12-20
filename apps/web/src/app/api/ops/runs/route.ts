import { opsRunSchema } from "@itinerary/schema";
import { authorized, empty } from "@/lib/ops-access";
import { opsRequest } from "@/lib/ops-sink";

// Operator CLI only. The read-only browser session cannot submit eval runs.
export async function POST(request: Request) {
  if (!process.env.OPS_TOKEN || !authorized(request, process.env.OPS_TOKEN)) return empty(401);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return empty(415);
  if (Number(request.headers.get("content-length")) > 8192) return empty(413);
  const run = opsRunSchema.safeParse(await request.json().catch(() => null));
  if (!run.success) return empty(400);
  try {
    if ((await opsRequest("/runs", run.data)).ok) return empty(204);
  } catch { /* No details about the internal service in the response. */ }
  return empty(503);
}
