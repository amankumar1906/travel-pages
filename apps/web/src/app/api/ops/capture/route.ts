import type { NextRequest } from "next/server";
import { z } from "zod";
import { canRead, captureUntil, empty, privateHeaders, setCapture } from "@/lib/ops-access";

const change = z.strictObject({ enabled: z.boolean() });

export function GET(request: NextRequest) {
  if (!canRead(request)) return empty(401);
  return Response.json({ until: captureUntil(request) }, { headers: privateHeaders });
}

export async function POST(request: NextRequest) {
  if (!canRead(request)) return empty(401);
  const origin = request.headers.get("origin");
  if (request.headers.get("sec-fetch-site") === "cross-site" ||
    (origin && URL.parse(origin)?.host !== request.headers.get("host"))) return empty(403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) return empty(415);
  if (Number(request.headers.get("content-length")) > 128) return empty(413);
  const body = change.safeParse(await request.json().catch(() => null));
  if (!body.success) return empty(400);
  return setCapture(request, body.data.enabled);
}
