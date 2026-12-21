import { describe, expect, it } from "vitest";
import { threadContextSchema, threadSchema, webSourcesSchema } from "./thread.ts";

const link = { title: "Hours and admission", url: "https://www.getty.edu/visit/center/plan/hours.html" };

describe("Travelbot web citations", () => {
  it("saves citations alongside the answer and keeps them outside the model context", () => {
    const turn = { question: "Open on Monday?", answer: "Closed Mondays.", sources: [link] };
    const thread = { reviewed: false, turns: [turn], pending: null, suggestions: [], dismissed: [] };
    expect(threadSchema.parse(thread)).toEqual(thread);
    expect(threadContextSchema.safeParse({ turns: [turn] }).success).toBe(false);
  });

  it("bounds the saved source list and rejects extra fields", () => {
    const five = Array.from({ length: 5 }, (_, i) => ({ ...link, url: link.url + "?day=" + i }));
    expect(webSourcesSchema.parse(five)).toEqual(five);
    for (const entries of [
      [], [...five, link], [{ ...link, title: " " }], [{ ...link, title: "x".repeat(241) }],
      [{ ...link, url: "https://museum.org/" + "a".repeat(2048) }], [{ ...link, html: "unexpected" }],
    ]) expect(webSourcesSchema.safeParse(entries).success).toBe(false);
  });

  it.each([
    "javascript:alert(1)", "data:text/html,example", "//www.getty.edu/", "http://www.getty.edu/",
    "https:www.getty.edu", "https://localhost/", "https://www.localhost/", "https://service/",
    "https://server.local/", "https://machine.internal/", "https://router.home.arpa/",
    "https://0x7f000001", "https://127.0.0.1/", "https://[::1]/", "https://10.0.0.1/", "https://www.getty.edu:8000/",
    "https://user:pass@www.getty.edu/", "https://user@www.getty.edu/", "https://www.getty.edu/?api-key=private",
    "https://www.getty.edu/?access_token=private", "https://www.getty.edu/#token=private",
    "https://www.getty.edu/?%73ig=private", "https://www.getty.edu/?X-Amz-Signature=private",
  ])("rejects unsafe citation URL %s", url => {
    expect(webSourcesSchema.safeParse([{ ...link, url }]).success).toBe(false);
  });
});
