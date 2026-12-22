import { createHmac, timingSafeEqual } from "node:crypto";

const sessionSeconds = 8 * 3600;
const optOutSeconds = 400 * 24 * 3600;
const viewerKey = () => process.env.OPS_VIEW_KEY;

function signature(key: string, deadline: string) {
  return createHmac("sha256", key).update("ops-view:" + deadline).digest("base64url");
}

function same(actual: string, expected: string) {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function authorized(authorization: string | undefined, secret: string | undefined) {
  return !!secret && secret.length >= 24 && same(authorization ?? "", "Bearer " + secret);
}

export function viewerUntil(header?: string) {
  const key = viewerKey();
  if (!key || key.length < 24 || !header) return null;
  const prefix = "tp-ops=";
  const raw = header.split(";").map(c => c.trim()).find(c => c.startsWith(prefix))?.slice(prefix.length);
  if (!raw) return null;
  const [deadline, mac, extra] = raw.split(".");
  return extra === undefined && Number(deadline) > Date.now() && mac &&
    same(mac, signature(key, deadline)) ? Number(deadline) : null;
}

function cookieAttributes(seconds: number, secure: boolean) {
  return "; Max-Age=" + seconds + "; HttpOnly; SameSite=Strict" + (secure ? "; Secure" : "");
}

export function sessionCookie(login: boolean, secure: boolean) {
  const deadline = String(Date.now() + sessionSeconds * 1000);
  const value = login ? deadline + "." + signature(viewerKey()!, deadline) : "";
  return "tp-ops=" + value + "; Path=/api/ops" + cookieAttributes(login ? sessionSeconds : 0, secure);
}

// Only a browser opt-out needs storage. This preference cannot authorize reads.
export function captureEnabled(header?: string) {
  return !header?.split(";").some(part => part.trim() === "tp-capture=off");
}

export function captureCookie(enabled: boolean, secure: boolean) {
  return "tp-capture=" + (enabled ? "" : "off") + "; Path=/api" +
    cookieAttributes(enabled ? 0 : optOutSeconds, secure);
}
