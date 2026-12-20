import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

export const sessionSeconds = 8 * 3600;
const cookieName = "tp-ops";
const viewerKey = () => process.env.OPS_VIEW_KEY;
const mac = (key: string, deadline: string) =>
  createHmac("sha256", key).update("ops-view:" + deadline).digest("base64url");

function same(actual: string, expected: string) {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function authorized(req: Request, secret = viewerKey()) {
  return !!secret && secret.length >= 24 && same(req.headers.get("authorization") ?? "", "Bearer " + secret);
}

export function canRead(req: NextRequest) {
  const key = viewerKey();
  const raw = req.cookies.get(cookieName)?.value;
  if (!key || key.length < 24 || !raw) return false;
  const [deadline, signature, extra] = raw.split(".");
  return extra === undefined && Number(deadline) > Date.now() && !!signature && same(signature, mac(key, deadline));
}

export const privateHeaders = { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" };
export function empty(status: number) {
  return new Response(null, { status, headers: privateHeaders });
}

export function session(req: NextRequest, login: boolean) {
  if (req.headers.get("sec-fetch-site") === "cross-site") return empty(403);
  if (login && !authorized(req)) return empty(401);
  const deadline = (Date.now() + sessionSeconds * 1000).toString();
  const response = new NextResponse(null, { status: 204, headers: privateHeaders });
  response.cookies.set(cookieName, login ? deadline + "." + mac(viewerKey()!, deadline) : "", {
    httpOnly: true, secure: req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https",
    sameSite: "strict", path: "/api/ops", maxAge: login ? sessionSeconds : 0,
  });
  return response;
}
