import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buildApp } from "../app.ts";
import type { Pool } from "../db.ts";
import { attachOps } from "./ops.ts";
import { planningRoutes } from "../routes/index.ts";
import { PostgresTripStore } from "../store.ts";

const send = fetch;
const token = "test-service-key-9876543210";
const ask = { task: "brief", today: "2026-12-20", turns: [], message: "My private trip" };

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("OPS_TOKEN", token);
  vi.stubEnv("AZURE_OPENAI_ENDPOINT", "https://provider.invalid");
  vi.stubEnv("AZURE_OPENAI_DEPLOYMENT", "test");
  vi.stubEnv("AZURE_OPENAI_API_KEY", "private-model-key");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

// Exercise the actual HTTP adapter and the database boundary, with a model
// stream that stays open until the browser has received its first update.
async function openStream(cookie = "") {
  let model!: ReadableStreamDefaultController<Uint8Array>;
  const provider = vi.fn<typeof fetch>(() => Promise.resolve(new Response(
    new ReadableStream<Uint8Array>({ start(controller) { model = controller; } }),
  )));
  vi.stubGlobal("fetch", provider);
  const query = vi.fn().mockResolvedValue({});
  const pool = { query } as unknown as Pool;
  const app = buildApp({ store: new PostgresTripStore(pool) });
  attachOps(app, pool, token);
  app.register(planningRoutes);
  const origin = await app.listen({ host: "127.0.0.1", port: 0 });
  const response = await send(origin + "/api/plan", {
    method: "POST", headers: { cookie, "Content-Type": "application/json", Accept: "application/x-ndjson" },
    body: JSON.stringify(ask),
  });
  const reader = response.body!.getReader();
  const first = await reader.read();
  expect(new TextDecoder().decode(first.value)).toContain('"type":"progress"');
  expect(query).not.toHaveBeenCalled();
  return { app, query, reader, model, provider, id: response.headers.get("x-trace-id") };
}

it("records one trace after delivery, and a slow write only waits at shutdown", async () => {
  const { app, reader, id, model, query } = await openStream();
  let finish!: () => void;
  const write = new Promise<void>(resolve => { finish = resolve; });
  query.mockReturnValue(write);
  const delta = JSON.stringify({ plan: null, answer: "Which dates?" });
  const events = [
    { type: "response.output_text.delta", delta },
    { type: "response.completed", response: { status: "completed", output: [] } },
  ];
  model.enqueue(new TextEncoder().encode(events.map(e => "data: " + JSON.stringify(e) + "\n\n").join("")));
  model.close();
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    text += new TextDecoder().decode(value);
  }
  expect(text).toContain("Which dates?");
  expect(query).toHaveBeenCalledTimes(2);
  const [kind, stored, payload] = query.mock.calls[0][1];
  expect({ kind, stored }).toEqual({ kind: "event", stored: id });
  expect(JSON.parse(payload)).toMatchObject({ task: "brief", modelCalls: 1, outcome: "ok" });
  expect(payload).not.toMatch(/Which dates|private/i);
  const [detailsId, details] = query.mock.calls[1][1];
  expect(detailsId).toBe(id);
  expect(JSON.parse(details).calls).toMatchObject([{
    request: expect.stringContaining(ask.message), response: expect.stringContaining("Which dates?"),
  }]);
  let closed = false;
  const shutdown = app.close().then(() => { closed = true; });
  await new Promise(resolve => setImmediate(resolve));
  expect(closed).toBe(false);
  finish();
  await shutdown;
});

it("cancels the model call when a client opts out and disconnects, retaining only the trace", async () => {
  const { app, reader, query, provider } = await openStream("tp-capture=off");
  await reader.cancel();
  await vi.waitFor(() => expect(query).toHaveBeenCalledOnce());
  expect(provider.mock.calls[0][1]?.signal?.aborted).toBe(true);
  expect(JSON.parse(query.mock.calls[0][1][2])).toMatchObject({ task: "brief", outcome: "cancelled" });
  await app.close();
});
