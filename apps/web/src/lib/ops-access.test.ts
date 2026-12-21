import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET, POST, DELETE } from "../app/api/ops/route";
import { POST as submit } from "../app/api/ops/runs/route";
import { recordOps } from "./ops-sink";

const viewer = "test-viewer-private-123456789";
const operator = "test-service-key-9876543210";
const url = "https://test.invalid/api/ops";
const call = (key?: string, cookie = "", suffix = "") => new NextRequest(url + suffix,
  { headers: { cookie, ...(key && { authorization: "Bearer " + key }) } });
const upstream = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", upstream.mockReset());
  vi.stubEnv("OPS_VIEW_KEY", viewer);
  vi.stubEnv("OPS_TOKEN", operator);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

it("requires a private key and a signed, scoped, expiring cookie before serving data", async () => {
  vi.useFakeTimers();
  expect((await GET(call())).status).toBe(401);
  expect(POST(call(operator)).status).toBe(401);
  expect(POST(call("wrong")).status).toBe(401);
  const login = POST(call(viewer));
  const set = login.headers.get("set-cookie")!;
  expect(login.status).toBe(204);
  expect(set).toMatch(/httponly/i);
  expect(set).toMatch(/secure/i);
  expect(set).toContain("Path=/api/ops");
  expect(set).not.toContain(viewer);
  const cookie = set.split(";")[0];
  expect((await GET(call("", cookie + "x"))).status).toBe(401);
  expect((await GET(call("", cookie, "?hours=2"))).status).toBe(400);
  expect((await submit(call(viewer, cookie))).status).toBe(401);
  expect(upstream).not.toHaveBeenCalled();
  upstream.mockResolvedValueOnce(Response.json({ hours: 24, asOf: new Date().toISOString(), runs: [], events: [], truncated: false }));
  const response = await GET(call("", cookie));
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toContain("no-store");
  expect(DELETE(call("", cookie)).headers.get("set-cookie")).toContain("Max-Age=0");
  vi.advanceTimersByTime(8 * 3600_000);
  expect((await GET(call("", cookie))).status).toBe(401);
});

it("fails closed when unconfigured, rejects arbitrary fields and ignores telemetry write failures", async () => {
  vi.stubEnv("OPS_VIEW_KEY", undefined);
  expect(POST(call(viewer)).status).toBe(401);
  const bad = new Request(url + "/runs", { method: "POST",
    headers: { authorization: "Bearer " + operator, "content-type": "application/json" },
    body: JSON.stringify({ text: "private" }) });
  expect((await submit(bad)).status).toBe(400);
  const log = vi.spyOn(console, "warn").mockImplementation(() => {});
  await recordOps({ raw: "secret" } as never);
  expect(upstream).not.toHaveBeenCalled();
  expect(JSON.stringify(log.mock.calls)).not.toContain("secret");
});

const sampleId = "1f36af8f-7b21-4807-859f-354560ad7958";
const cookieFrom = (response: Response) => response.headers.get("set-cookie")!.split(";")[0];

it("requires explicit authenticated capture, scoped to this browser and bounded by the viewer session", async () => {
  vi.useFakeTimers();
  const login = cookieFrom(POST(call(viewer)));
  const write = (cookie: string, enabled: boolean, origin = "https://test.invalid") =>
    new NextRequest(url + "/capture", { method: "POST", headers: { cookie, origin, host: "test.invalid",
      "Content-Type": "application/json" }, body: JSON.stringify({ enabled }) });
  const out = DELETE(call("", login));
  expect(out.headers.get("set-cookie")).toContain("tp-capture=");
  const capture = await import("../app/api/ops/capture/route");
  expect((await capture.POST(write("", true))).status).toBe(401);
  expect((await capture.POST(write(login, true, "https://unrelated.invalid"))).status).toBe(403);
  expect(await capture.GET(call("", login)).json()).toEqual({ until: null });
  const enabled = await capture.POST(write(login, true));
  expect(enabled.status).toBe(200);
  const until = Date.now() + 15 * 60_000;
  expect(await enabled.json()).toEqual({ until });
  expect(enabled.headers.get("set-cookie")).toMatch(/HttpOnly/i);
  expect(enabled.headers.get("set-cookie")).toMatch(/SameSite=strict/i);
  const ticket = cookieFrom(enabled);
  expect(ticket).not.toContain(viewer);
  expect(capture.GET(call("", ticket)).status).toBe(401);
  expect(await capture.GET(call("", login + "; " + ticket)).json()).toEqual({ until });
  expect(await capture.GET(call("", login + "; " + ticket + "x")).json()).toEqual({ until: null });
  const stopped = await capture.POST(write(login + "; " + ticket, false));
  expect(stopped.headers.get("set-cookie")).toContain("Max-Age=0");
  vi.advanceTimersByTime(15 * 60_000);
  expect(await capture.GET(call("", login + "; " + ticket)).json()).toEqual({ until: null });
  vi.advanceTimersByTime(7 * 3600_000 + 44 * 60_000);
  expect(await (await capture.POST(write(login, true))).json()).toEqual({ until: Date.now() + 60_000 });
});

it("returns only the requested details after login and never caches or forwards a bad payload", async () => {
  const { GET: details } = await import("../app/api/ops/details/[id]/route");
  const login = cookieFrom(POST(call(viewer)));
  const read = (cookie: string, id = sampleId) => details(call("", cookie, "/details/" + id),
    { params: Promise.resolve({ id }) });
  expect((await read("")).status).toBe(401);
  expect((await read(login, "../events")).status).toBe(400);
  expect(upstream).not.toHaveBeenCalled();
  const item = { id: sampleId, source: "operator",
    calls: [{ index: 1, model: "demo", status: "completed", request: "test", response: "result", durationMs: 100 }] };
  upstream.mockResolvedValueOnce(Response.json(item))
    .mockResolvedValueOnce(Response.json({ ...item, id: "69d878b5-1c91-475c-af50-1446893c4409" }))
    .mockResolvedValueOnce(Response.json({ ...item, token: "forbidden" }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  const result = await read(login);
  expect(result.headers.get("cache-control")).toContain("no-store");
  expect(await result.json()).toEqual(item);
  expect((await read(login)).status).toBe(503);
  expect((await read(login)).status).toBe(503);
  expect((await read(login)).status).toBe(404);
});
