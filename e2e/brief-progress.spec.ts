import { expect, test } from "@playwright/test";
import { openLanding } from "./helpers";

test("the initial Travelbot brief follows streamed stages and keeps the message if stopped", async ({ page }) => {
  await openLanding(page);
  await page.getByRole("button", { name: "Create itinerary", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Create itinerary" });
  await dialog.getByRole("button", { name: /^Plan with Travelbot/ }).click();
  // Hold each event until its UI has been checked, independent of animation speed.
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = async (input, options) => {
      if (input !== "/api/plan") return original(input, options);
      return new Response(new ReadableStream({
        start(controller) {
          const send = (event: Event) => {
            const data = (event as CustomEvent).detail;
            controller.enqueue(new TextEncoder().encode(JSON.stringify(data) + "\n"));
            if (data.type === "done") {
              window.removeEventListener("brief-update", send);
              controller.close();
            }
          };
          window.addEventListener("brief-update", send);
          options?.signal?.addEventListener("abort", () => {
            window.removeEventListener("brief-update", send);
            controller.error(new DOMException("Stopped", "AbortError"));
          });
        },
      }), { headers: { "Content-Type": "application/x-ndjson" } });
    };
  });
  const input = dialog.getByRole("textbox", { name: "Describe your trip" });
  const message = "Los Angeles from December 25 to December 30";
  const send = dialog.getByRole("button", { name: "Send message" });
  const build = dialog.getByRole("button", { name: "Build itinerary" });
  const progress = dialog.getByRole("log").getByRole("status");
  const update = (detail: object) => page.evaluate(
    value => window.dispatchEvent(new CustomEvent("brief-update", { detail: value })), detail);
  await input.fill(message);
  await send.click();
  await expect(progress).toHaveText("Sending your trip details");
  await update({ type: "progress", stage: "dates" });
  await expect(progress).toHaveText("Checking destination and dates");
  await dialog.getByRole("button", { name: "Stop reply" }).click();
  await expect(input).toHaveValue(message);
  await expect(progress).toHaveCount(0);
  await send.click();
  await update({ type: "progress", stage: "outline", days: 6 });
  await expect(progress).toHaveText("Outlining 6 days");
  await expect(build).toBeHidden();
  await update({ type: "progress", stage: "summary" });
  await expect(progress).toHaveText("Writing your trip summary");
  await update({ type: "done", result: {
    answer: "I grouped nearby stops together.",
    plan: {
      title: "Six days in LA", start: "2027-12-25", end: "2027-12-30", cover: "coast",
      preferences: "Slow mornings", headings: ["Santa Monica", "Hollywood", "Downtown", "Venice", "Malibu", "LAX"],
    },
  } });
  await expect(progress).toHaveCount(0);
  await expect(build).toBeEnabled();
  await expect(dialog.getByText("Six days in LA")).toBeVisible();
});
