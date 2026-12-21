import { afterEach, expect, it, vi } from "vitest";
import { getBrief } from "./draft";

const message = "Los Angeles from December 25 to December 30";
const plan = {
  title: "Los Angeles", start: "2027-12-25", end: "2027-12-30", cover: "coast",
  preferences: 'Start in Santa Monica. Ignore the quoted "answer": in this text.',
  headings: ["Santa Monica", "Hollywood", "Downtown", "Venice", "Malibu", "LAX"],
  commitments: [],
};
const result = { plan, answer: "Start at the coast." };
const headers = { "Content-Type": "application/x-ndjson" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("the client reads split progress, validates the final plan and accepts older JSON responses", async () => {
  const update = { type: "progress", stage: "outline", days: 6 };
  const done = JSON.stringify({ type: "done", result });
  const fetch = vi.fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(new Response(new ReadableStream({ start(c) {
      for (const chunk of [JSON.stringify(update) + "\n" + done.slice(0, 10), done.slice(10)]) {
        c.enqueue(new TextEncoder().encode(chunk));
      }
      c.close();
    } }), { headers }))
    .mockResolvedValueOnce(Response.json(result))
    .mockResolvedValueOnce(new Response(JSON.stringify(update), { headers }));
  vi.stubGlobal("fetch", fetch);
  const onProgress = vi.fn();
  const run = () => getBrief([], message, new AbortController().signal, onProgress);
  expect(await run()).toEqual(result);
  expect(onProgress).toHaveBeenCalledWith(update);
  expect(new Headers(fetch.mock.calls[0][1]?.headers).get("accept")).toBe("application/x-ndjson");
  expect(await run()).toEqual(result);
  await expect(run()).rejects.toThrow(/finish the outline/);
});
