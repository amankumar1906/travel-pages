import { createHmac, timingSafeEqual } from "node:crypto";

const sessionSeconds = 8 * 3600;
const captureSeconds = 15 * 60;
const viewerKey = () => process.env.OPS_VIEW_KEY;
type CookieName = "tp-ops" | "tp-capture";

function signature(key: string, deadline: string, name: CookieName) {
  const purpose = name === "tp-ops" ? "ops-view" : "ops-capture";
  return createHmac("sha256", key).update(purpose + ":" + deadline).digest("base64url");
}

function same(actual: string, expected: string) {
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function authorized(authorization: string | undefined, secret: string | undefined) {
  return !!secret && secret.length >= 24 && same(authorization ?? "", "Bearer " + secret);
}

function validUntil(header: string | undefined, name: CookieName) {
  const key = viewerKey();
  if (!key || key.length < 24 || !header) return null;
  const prefix = name + "=";
  const raw = header.split(";").map(c => c.trim()).find(c => c.startsWith(prefix))?.slice(prefix.length);
  if (!raw) return null;
  const [deadline, mac, extra] = raw.split(".");
  return extra === undefined && Number(deadline) > Date.now() && mac &&
    same(mac, signature(key, deadline, name)) ? Number(deadline) : null;
}

export const viewerUntil = (header?: string) => validUntil(header, "tp-ops");
export const captureUntil = (header?: string) => validUntil(header, "tp-capture");

// The only cookie values we emit are digits, a dot and a base64url signature.
// Capture permission can reach the planner, while dashboard access cannot.
function cookie(name: CookieName, deadline: number | null, secure: boolean) {
  const path = name === "tp-ops" ? "/api/ops" : "/api";
  const value = deadline ? deadline + "." + signature(viewerKey()!, String(deadline), name) : "";
  const seconds = deadline ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000)) : 0;
  return name + "=" + value + "; Path=" + path + "; Max-Age=" + seconds +
    "; HttpOnly; SameSite=Strict" + (secure ? "; Secure" : "");
}

export function sessionCookies(login: boolean, secure: boolean) {
  return [
    cookie("tp-ops", login ? Date.now() + sessionSeconds * 1000 : null, secure),
    cookie("tp-capture", null, secure),
  ];
}

export function captureCookie(enabled: boolean, viewerExpires: number, secure: boolean) {
  const until = enabled ? Math.min(viewerExpires, Date.now() + captureSeconds * 1000) : null;
  return { until, header: cookie("tp-capture", until, secure) };
}
