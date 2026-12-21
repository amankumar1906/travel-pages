import { expect, test } from "@playwright/test";

test("Fastify serves the UI, its assets and API at the same origin", async ({ request }) => {
  const home = await request.get("/");
  expect(home.status()).toBe(200);
  const html = await home.text();
  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
  expect(script).toBeTruthy();
  const bundle = await request.get(script!);
  expect(bundle.headers()["content-type"]).toContain("javascript");
  expect(bundle.headers()["cache-control"]).toContain("immutable");
  expect(await bundle.text()).not.toContain("AZURE_OPENAI_API_KEY");
  for (const url of ["/ops", "/i/11111111-1111-4111-8111-111111111111"]) {
    const page = await request.get(url);
    expect(page.headers()["x-robots-tag"]).toContain("noindex");
    expect(page.headers()["cache-control"]).toContain("no-store");
    expect(await page.text()).toBe(html);
  }
  expect((await request.get("/api/ops")).status()).toBe(401);
  for (const path of ["/api/unknown", "/internal/ops", "/assets/no-such-file.js"]) {
    const response = await request.get(path);
    expect(response.status()).toBe(404);
    expect(response.headers()["content-type"]).not.toContain("text/html");
  }
  expect(await (await request.get("/readyz")).json()).toEqual({ status: "ready" });
});

test("the public planning routes retain their origin and request-size checks", async ({ request }) => {
  for (const path of ["/api/plan", "/api/places", "/api/play-trip"]) {
    const response = await request.post(path, { headers: { origin: "https://other.example" }, data: {} });
    expect(response.status()).toBe(403);
    expect(response.headers()["cache-control"]).toContain("no-store");
  }
  const huge = await request.post("/api/places", { data: { query: "a".repeat(25_000) } });
  expect(huge.status()).toBe(413);
  const invalid = await request.post("/api/plan", { data: "{", headers: { "content-type": "application/json" } });
  expect(invalid.status()).toBe(400);
});
