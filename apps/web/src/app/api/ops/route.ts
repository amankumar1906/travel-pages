import type { NextRequest } from "next/server";
import { opsSnapshotSchema } from "@itinerary/schema";
import { canRead, empty, privateHeaders, session } from "@/lib/ops-access";
import { opsRequest } from "@/lib/ops-sink";

export function POST(request: NextRequest) { return session(request, true); }
export function DELETE(request: NextRequest) { return session(request, false); }

export async function GET(request: NextRequest) {
  if (!canRead(request)) return empty(401);
  const hours = Number(request.nextUrl.searchParams.get("hours") ?? "24");
  if (hours !== 1 && hours !== 24 && hours !== 168) return empty(400);
  try {
    const upstream = await opsRequest(`?hours=${hours}`);
    if (upstream.ok) {
      const snapshot = opsSnapshotSchema.parse(await upstream.json());
      return Response.json(snapshot, { headers: privateHeaders });
    }
  } catch { /* Distinguish telemetry outages from an empty snapshot. */ }
  return empty(503);
}
