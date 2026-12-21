import type { NextRequest } from "next/server";
import { z } from "zod";
import { opsDetailsSchema } from "@itinerary/schema";
import { canRead, empty, privateHeaders } from "@/lib/ops-access";
import { opsRequest } from "@/lib/ops-sink";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  if (!canRead(request)) return empty(401);
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return empty(400);
  try {
    const upstream = await opsRequest(`/details/${id}`);
    if (upstream.status === 404) return empty(404);
    if (upstream.ok) {
      const details = opsDetailsSchema.parse(await upstream.json());
      if (details.id === id) return Response.json(details, { headers: privateHeaders });
    }
  } catch { /* Never forward an upstream error or unvalidated content. */ }
  return empty(503);
}
