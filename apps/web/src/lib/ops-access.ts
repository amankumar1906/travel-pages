import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";

export const sessionSeconds = 8 * 3600;
const cookieName = "tp-ops";
const captureCookie = "tp-capture";
const captureSeconds = 15 * 60;
const viewerKey = () => process.env.OPS_VIEW_KEY;
const mac = (key: string, deadline: string, purpose = "ops-view") =>
  createHmac("sha256", key).update(purpose + ":" + deadline).digest("base64url");

function same(actual: string, expected: string) {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function authorized(req: Request, secret = viewerKey()) {
  return !!secret && secret.length >= 24 && same(req.headers.get("authorization") ?? "", "Bearer " + secret);
}

function validUntil(raw: string | undefined, purpose: "ops-view" | "ops-capture") {
  const key = viewerKey();
  if (!key || key.length < 24 || !raw) return null;
  const [deadline, signature, extra] = raw.split(".");
  return extra === undefined && Number(deadline) > Date.now() && signature &&
    same(signature, mac(key, deadline, purpose)) ? Number(deadline) : null;
}

export function canRead(req: NextRequest) {
  return validUntil(req.cookies.get(cookieName)?.value, "ops-view") !== null;
}

// The planner only receives a short-lived capture flag. This flag cannot
// authorize reading traces, and the dashboard cookie never leaves /api/ops.
export function captureUntil(req: Request) {
  const prefix = captureCookie + "=";
  const raw = req.headers.get("cookie")?.split(";").map(c => c.trim())
    .find(c => c.startsWith(prefix))?.slice(prefix.length);
  return validUntil(raw, "ops-capture");
}

function setCaptureCookie(response: NextResponse, req: NextRequest, until: number | null) {
  response.cookies.set(captureCookie, until ? until + "." + mac(viewerKey()!, String(until), "ops-capture") : "", {
    httpOnly: true, secure: req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https",
    sameSite: "strict", path: "/api", maxAge: until ? Math.ceil((until - Date.now()) / 1000) : 0,
  });
}

export function setCapture(req: NextRequest, enabled: boolean) {
  const expires = validUntil(req.cookies.get(cookieName)?.value, "ops-view");
  if (!expires) return empty(401);
  const until = enabled ? Math.min(expires, Date.now() + captureSeconds * 1000) : null;
  const response = NextResponse.json({ until }, { headers: privateHeaders });
  setCaptureCookie(response, req, until);
  return response;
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
  if (!login || req.cookies.has(captureCookie)) setCaptureCookie(response, req, null);
  return response;
}
