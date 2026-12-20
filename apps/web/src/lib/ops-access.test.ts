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
