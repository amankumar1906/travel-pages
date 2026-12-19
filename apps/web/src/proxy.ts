import { NextResponse, type NextRequest } from "next/server";
import { isTripId } from "@itinerary/schema";

// Keep the browser on the public web origin. Only a validated room path is
// ever forwarded to the private API, which checks the origin a second time.
export function proxy(request: NextRequest) {
  const id = request.nextUrl.pathname.slice("/live/".length);
  const origin = request.headers.get("origin");
  if (!isTripId(id)) return new NextResponse(null, { status: 404 });
  if (origin !== request.nextUrl.protocol + "//" + request.headers.get("host")) {
    return new NextResponse(null, { status: 403 });
  }
  const upstream = process.env.API_URL ?? "http://127.0.0.1:4000";
  return NextResponse.rewrite(new URL("/live/" + id, upstream));
}

export const config = { matcher: ["/live/:id"] };
