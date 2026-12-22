import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildApp } from "../app.ts";
import type { Pool } from "../db.ts";
import { attachOps } from "./ops.ts";
import { PostgresTripStore } from "../store.ts";

const viewer = "test-viewer-private-123456789";
const operator = "test-service-key-9876543210";
const url = "/api/ops";
const query = vi.fn();
const pool = { query } as unknown as Pool;
const app = buildApp({ store: new PostgresTripStore(pool) });
attachOps(app, pool, operator);
const headers = { host: "test.invalid", "x-forwarded-proto": "https" };
const login = (key = viewer) => app.inject({ url, method: "POST", headers: { ...headers, authorization: "Bearer " + key } });
const read = (cookie = "", suffix = "") => app.inject({ url: url + suffix, headers: { ...headers, cookie } });
const logout = (cookie: string) => app.inject({ url, method: "DELETE", headers: { ...headers, cookie } });
const firstCookie = (set: string | string[] | undefined) =>
  (Array.isArray(set) ? set[0] : set!).split(";")[0];

beforeEach(() => {
  query.mockReset();
  vi.stubEnv("OPS_VIEW_KEY", viewer);
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

it("requires a private key and a signed, scoped, expiring cookie before serving data", async () => {
  expect((await read()).statusCode).toBe(401);
  expect((await login(operator)).statusCode).toBe(401);
  expect((await login("wrong")).statusCode).toBe(401);
  const response = await login();
  const set = response.headers["set-cookie"]!;
  expect(response.statusCode).toBe(204);
  expect(String(set)).toMatch(/httponly/i);
  expect(String(set)).toMatch(/secure/i);
  expect(String(set)).toContain("Path=/api/ops");
  expect(String(set)).not.toContain(viewer);
  const cookie = firstCookie(set);
  expect((await read(cookie + "x")).statusCode).toBe(401);
  expect((await read(cookie, "?hours=2")).statusCode).toBe(400);
  expect((await app.inject({ method: "POST", url: url + "/runs",
    headers: { authorization: "Bearer " + viewer, cookie } })).statusCode).toBe(401);
  expect(query).not.toHaveBeenCalled();
  query.mockResolvedValueOnce({ rows: [{ as_of: new Date(), kind: null }] });
  const snapshot = await read(cookie);
  expect(snapshot.statusCode).toBe(200);
  expect(snapshot.headers["cache-control"]).toContain("no-store");
  expect(snapshot.headers["x-robots-tag"]).toContain("noindex");
  expect(String((await logout(cookie)).headers["set-cookie"])).toContain("Max-Age=0");
  vi.advanceTimersByTime(8 * 3600_000);
  expect((await read(cookie)).statusCode).toBe(401);
});

it("fails closed when unconfigured and rejects arbitrary fields", async () => {
  vi.stubEnv("OPS_VIEW_KEY", undefined);
  expect((await login()).statusCode).toBe(401);
  const bad = await app.inject({ url: url + "/runs", method: "POST",
    headers: { authorization: "Bearer " + operator }, payload: { text: "private" } });
  expect(bad.statusCode).toBe(400);
  expect(bad.body).not.toContain("private");
  expect(query).not.toHaveBeenCalled();
});

const preference = "/api/plan/capture";
const getPreference = (cookie = "") => app.inject({ url: preference, headers: { ...headers, cookie } });
const write = (url: string, cookie: string, enabled: boolean, origin = "https://test.invalid") =>
  app.inject({ url, method: "POST", headers: { ...headers, cookie, origin }, payload: { enabled } });

it("captures from the first anonymous call independently of dashboard access or elapsed time", async () => {
  const first = await getPreference();
  expect(first.statusCode).toBe(200);
  expect(first.json()).toEqual({ enabled: true, available: true });
  expect(first.headers["cache-control"]).toContain("no-store");
  expect(first.headers["set-cookie"]).toBeUndefined();
  const session = await login();
  expect(String(session.headers["set-cookie"])).not.toContain("tp-capture");
  const cookie = firstCookie(session.headers["set-cookie"]);
  expect((await read(cookie, "/capture")).json()).toEqual(first.json());
  vi.advanceTimersByTime(48 * 3600_000);
  expect((await read(cookie, "/capture")).statusCode).toBe(401);
  expect((await getPreference()).json()).toEqual(first.json());
  expect(query).not.toHaveBeenCalled();
});

it("keeps a browser opt-out across sign-ins and sign-outs without granting access to logs", async () => {
  const off = await write(preference, "", false);
  expect(off.statusCode).toBe(200);
  expect(off.json()).toEqual({ enabled: false, available: true });
  const set = off.headers["set-cookie"]!;
  expect(String(set)).toMatch(/Path=\/api;.*HttpOnly.*SameSite=Strict.*Secure/i);
  const cookie = firstCookie(set);
  expect((await read(cookie)).statusCode).toBe(401);
  expect((await read(cookie, "/capture")).statusCode).toBe(401);
  expect((await write(url + "/capture", cookie, true)).statusCode).toBe(401);
  expect((await read(cookie, "/details/1f36af8f-7b21-4807-859f-354560ad7958")).statusCode).toBe(401);
  const signed = firstCookie((await login()).headers["set-cookie"]) + "; " + cookie;
  expect((await read(signed, "/capture")).json()).toEqual(off.json());
  expect(String((await logout(signed)).headers["set-cookie"])).not.toContain("tp-capture");
  vi.advanceTimersByTime(3600_000);
  expect((await getPreference(cookie)).json()).toEqual(off.json());
  expect((await getPreference()).json().enabled).toBe(true);
  const on = await write(url + "/capture", signed, true);
  expect(on.json()).toEqual({ enabled: true, available: true });
  expect(String(on.headers["set-cookie"])).toContain("Max-Age=0");
  expect(query).not.toHaveBeenCalled();
});

it("rejects cross-origin and malformed preferences", async () => {
  expect((await write(preference, "", true, "https://unrelated.invalid")).statusCode).toBe(403);
  const invalid = await app.inject({ url: preference, method: "POST", headers, payload: { enabled: "yes" } });
  expect(invalid.statusCode).toBe(400);
  expect(invalid.headers["set-cookie"]).toBeUndefined();
});

it("returns only authenticated, valid details and hides storage failures", async () => {
  const id = "1f36af8f-7b21-4807-859f-354560ad7958";
  const cookie = firstCookie((await login()).headers["set-cookie"]);
  const path = "/details/" + id;
  expect((await read("", path)).statusCode).toBe(401);
  expect((await read(cookie, "/details/invalid")).statusCode).toBe(400);
  expect(query).not.toHaveBeenCalled();
  const payload = { source: "operator", calls: [
    { index: 1, model: "demo", status: "completed", request: "test", response: "result", durationMs: 100 },
  ] };
  query.mockResolvedValueOnce({ rows: [{ payload }] })
    .mockResolvedValueOnce({ rows: [{ payload: { ...payload, token: "forbidden" } }] })
    .mockRejectedValueOnce(new Error("forbidden"))
    .mockResolvedValueOnce({ rows: [] });
  const result = await read(cookie, path);
  expect(result.headers["cache-control"]).toContain("no-store");
  expect(result.json()).toEqual({ ...payload, id });
  expect(query.mock.calls[0][1]).toEqual([id]);
  for (let i = 0; i < 2; i++) {
    const unavailable = await read(cookie, path);
    expect(unavailable.statusCode).toBe(503);
    expect(unavailable.body).not.toContain("forbidden");
  }
  expect((await read(cookie, path)).statusCode).toBe(404);
});
