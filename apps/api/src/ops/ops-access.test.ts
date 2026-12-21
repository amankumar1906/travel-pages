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

it("requires explicit authenticated capture, scoped to this browser and bounded by the viewer session", async () => {
  const cookie = firstCookie((await login()).headers["set-cookie"]);
  const write = (cookie: string, enabled: boolean, origin = "https://test.invalid") =>
    app.inject({ url: url + "/capture", method: "POST", headers: { ...headers, cookie, origin }, payload: { enabled } });
  const readCapture = (cookie: string) => read(cookie, "/capture");
  expect(String((await logout(cookie)).headers["set-cookie"])).toContain("tp-capture=");
  expect((await write("", true)).statusCode).toBe(401);
  expect((await write(cookie, true, "https://unrelated.invalid")).statusCode).toBe(403);
  expect((await readCapture(cookie)).json()).toEqual({ until: null });
  const enabled = await write(cookie, true);
  expect(enabled.statusCode).toBe(200);
  const until = Date.now() + 15 * 60_000;
  expect(enabled.json()).toEqual({ until });
  expect(String(enabled.headers["set-cookie"])).toMatch(/HttpOnly/i);
  expect(String(enabled.headers["set-cookie"])).toMatch(/SameSite=strict/i);
  const ticket = firstCookie(enabled.headers["set-cookie"]);
  expect(ticket).not.toContain(viewer);
  expect((await readCapture(ticket)).statusCode).toBe(401);
  expect((await readCapture(ticket.replace("tp-capture=", "tp-ops="))).statusCode).toBe(401);
  expect((await readCapture(cookie + "; " + ticket)).json()).toEqual({ until });
  expect((await readCapture(cookie + "; " + ticket + "x")).json()).toEqual({ until: null });
  expect(String((await write(cookie + "; " + ticket, false)).headers["set-cookie"])).toContain("Max-Age=0");
  vi.advanceTimersByTime(15 * 60_000);
  expect((await readCapture(cookie + "; " + ticket)).json()).toEqual({ until: null });
  vi.advanceTimersByTime(7 * 3600_000 + 44 * 60_000);
  expect((await write(cookie, true)).json()).toEqual({ until: Date.now() + 60_000 });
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
