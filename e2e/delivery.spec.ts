import { expect, test, type Page } from "@playwright/test";
import { EXAMPLE_JSON, importTrip } from "./helpers";

const text = "Meet at the west entrance at 11:30?";
const trigger = (page: Page) => page.getByRole("button", { name: "Trip chat", exact: true });

async function openChat(page: Page) {
  await expect(trigger(page)).toHaveAttribute("data-peer-count", "1");
  await trigger(page).click();
  const chat = page.getByRole("dialog", { name: "Trip chat" });
  const field = chat.getByRole("textbox", { name: "Message your group" });
  const send = chat.getByRole("button", { name: "Send to trip" });
  const log = chat.getByRole("log");
  return { chat, field, send, log };
}

test("a message stays in the composer until the server confirms it, and stays mine on reload", async ({ page }) => {
  let forward!: () => void;
  let captured!: () => void;
  const held = new Promise<void>(resolve => { captured = resolve; });
  await page.routeWebSocket(/\/live\//, socket => {
    const server = socket.connectToServer();
    socket.onMessage(data => {
      if (JSON.parse(data.toString()).type !== "message") return server.send(data);
      forward = () => server.send(data);
      captured();
    });
  });
  await importTrip(page, EXAMPLE_JSON);
  const { field, send, log } = await openChat(page);
  await field.fill(text);
  await field.press("Enter");
  await held;
  await expect(field).toHaveValue(text);
  await expect(send).toBeDisabled();
  await expect(log.getByText(text, { exact: true })).toHaveCount(0);
  forward();
  await expect(log.getByText(text, { exact: true })).toHaveCount(1);
  await expect(field).toHaveValue("");
  await page.reload();
  await expect(trigger(page)).toHaveAccessibleDescription("1 here");
  await openChat(page);
  await expect(log.getByText(text, { exact: true })).toBeVisible();
  await expect(log.getByText("You", { exact: true })).toBeVisible();
});

test("a rejected message is editable and retrying sends just one copy", async ({ page }) => {
  // Deliver the server's rate-limit response deterministically without racing a five-second window.
  const warning = "Please wait a few seconds before sending more.";
  let reject = true;
  await page.routeWebSocket(/\/live\//, socket => {
    const server = socket.connectToServer();
    socket.onMessage(data => {
      if (reject && JSON.parse(data.toString()).type === "message") {
        reject = false;
        socket.send(JSON.stringify({ type: "error", message: warning }));
      } else server.send(data);
    });
  });
  await importTrip(page, EXAMPLE_JSON);
  const { chat, field, send, log } = await openChat(page);
  await field.fill(text);
  await send.click();
  await expect(chat.getByRole("alert")).toHaveText(warning);
  await expect(field).toHaveValue(text);
  await expect(field).toBeEditable();
  await expect(log.getByText(text, { exact: true })).toHaveCount(0);
  await send.click();
  await expect(log.getByText(text, { exact: true })).toHaveCount(1);
  await expect(chat.getByRole("alert")).toHaveCount(0);
  await expect(field).toHaveValue("");
});

test("a disconnect during a send keeps the draft for manual retry after reconnect", async ({ page }) => {
  let interrupted = false;
  let resume!: () => void;
  const reconnect = new Promise<void>(resolve => { resume = resolve; });
  await page.routeWebSocket(/\/live\//, async socket => {
    if (interrupted) await reconnect;
    const server = socket.connectToServer();
    socket.onMessage(data => {
      const packet = JSON.parse(data.toString());
      if (!interrupted && packet.type === "message" && packet.text === text) {
        interrupted = true;
        void server.close();
        void socket.close();
      } else server.send(data);
    });
  });
  await importTrip(page, EXAMPLE_JSON);
  const { field, send, log } = await openChat(page);
  await field.fill("On my way");
  await field.press("Enter");
  await expect(log.getByText("On my way")).toBeVisible();
  await expect(field).toHaveValue("");
  await field.fill(text);
  await field.press("Enter");
  try {
    await expect(trigger(page)).toHaveAttribute("data-peer-count", "0");
  } finally {
    resume();
  }
  await expect(trigger(page)).toHaveAttribute("data-peer-count", "1");
  await expect(log.getByText("You", { exact: true })).toBeVisible();
  await expect(field).toHaveValue(text);
  await expect(field).toBeEditable();
  await expect(log.getByText(text, { exact: true })).toHaveCount(0);
  await send.click();
  await expect(log.getByText(text, { exact: true })).toHaveCount(1);
  await expect(field).toHaveValue("");
});
