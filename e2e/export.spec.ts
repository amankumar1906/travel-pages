import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { decodePDFRawStream, PageSizes, PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream } from "pdf-lib";
import { importTrip } from "./helpers";

async function downloadPdf(page: Page) {
  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export PDF", exact: true }).click();
  const download = await downloading;
  const bytes = await readFile(await download.path());
  expect(bytes.subarray(0, 5).toString()).toBe("%PDF-");
  const pdf = await PDFDocument.load(bytes);
  expect(download.suggestedFilename()).toBe(`${pdf.getTitle()}.pdf`);
  for (const sheet of pdf.getPages()) {
    expect(sheet.getSize()).toEqual({ width: PageSizes.A4[0], height: PageSizes.A4[1] });
  }
  return pdf;
}

/** Read the native text and Unicode alternatives in this exporter's content streams. */
function textOf(pdf: PDFDocument) {
  return pdf.getPages().map(sheet => {
    const contents = sheet.node.Contents();
    const parts = contents instanceof PDFArray ? contents.asArray() : [contents];
    return parts.map(part => {
      const stream = pdf.context.lookup(part);
      if (!(stream instanceof PDFRawStream)) throw new Error("Missing PDF content stream");
      const operators = Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1");
      return Array.from(operators.matchAll(/<([0-9a-f]+)>/gi), m => PDFHexString.of(m[1]).decodeText()).join("\n");
    }).join("\n");
  }).join("\n");
}

test("export stays at the right edge while the day tabs scroll", async ({ page }) => {
  const days = Array.from({ length: 21 }, (_, i) => ({
    date: "2027-05-" + String(i + 1).padStart(2, "0"), activities: [],
  }));
  await importTrip(page, JSON.stringify({ title: "Three weeks", days }));
  const tabs = page.getByRole("navigation", { name: "Itinerary days" });
  const last = tabs.getByRole("link", { name: /^Day 21 / });
  const button = page.getByRole("button", { name: "Export PDF" });
  await expect(last).not.toBeInViewport();
  const before = (await button.boundingBox())!;
  const nav = (await tabs.boundingBox())!;
  expect(before.x).toBeGreaterThanOrEqual(nav.x + nav.width);
  expect(Math.abs(before.y + before.height / 2 - nav.y - nav.height / 2)).toBeLessThan(2);
  await last.click();
  await expect(last).toBeInViewport();
  await expect(button).toBeInViewport({ ratio: 1 });
  expect((await button.boundingBox())!.x).toBeCloseTo(before.x, 0);
});

test("downloads a covered A4 itinerary with times, notes and travel from the previous stop", async ({ page }) => {
  await importTrip(page, JSON.stringify({
    title: "A day in Porto",
    cover: "coast",
    days: [{
      date: "2027-05-15",
      activities: [
        { name: "Coffee", time: "08:30", address: "Rua das Flores", travel: { mode: "flight" } },
        { name: "Riverside", notes: "Meet by the bridge.", travel: { mode: "walk", minutes: 13, km: 0.9, source: "estimate" } },
      ],
    }],
  }));
  const pdf = await downloadPdf(page);
  expect(pdf.getTitle()).toBe("A day in Porto");
  expect(pdf.getPageCount()).toBe(1);
  expect(pdf.getPage(0).node.Resources()?.lookup(PDFName.of("XObject"), PDFDict).keys()).toHaveLength(1);
  const text = textOf(pdf);
  for (const part of ["Sat 15 May 2027", "08:30", "Coffee", "Rua das Flores", "Anytime", "Riverside", "Meet by the bridge."]) {
    expect(text).toContain(part);
  }
  expect(text).toMatch(/Coffee[\s\S]+Walk.+13 min.+0.9 km.+Estimated[\s\S]+Riverside/);
  expect(text).not.toContain("Flight");
});

test("prints overnight plans between days and leaves unplanned nights optional", async ({ page }) => {
  await importTrip(page, JSON.stringify({ title: "Long weekend", days: [
    { date: "2028-05-11", activities: [{ name: "Dinner" }],
      overnight: { kind: "stay", name: "Canal House", address: "2 River Lane", arrival: "drive", departure: "walk" } },
    { date: "2028-05-12", activities: [{ name: "Coffee" }], overnight: { kind: "transit", mode: "train" } },
    { date: "2028-05-13", activities: [] },
    { date: "2028-05-14", activities: [] },
  ] }));
  const text = textOf(await downloadPdf(page));
  expect(text.match(/Overnight/g)).toHaveLength(2);
  expect(text).toMatch(/Dinner[\s\S]*Canal House[\s\S]*2 River Lane[\s\S]*Drive[\s\S]*Walk[\s\S]*Coffee[\s\S]*Train/);
});

test("keeps long notes, Unicode and empty days across page breaks", async ({ page }) => {
  await importTrip(page, JSON.stringify({
    title: "Kyoto",
    cover: "plain",
    days: [
      { date: "2027-04-02", activities: [
        { name: "伏見稲荷大社", notes: "Start of notes\n" + "An entry\n".repeat(100) + "End of notes" },
        { name: "Lunch", address: "京都市" },
      ] },
      { date: "2027-04-03", activities: [] },
    ],
  }));
  const pdf = await downloadPdf(page);
  expect(pdf.getPageCount()).toBeGreaterThan(1);
  const text = textOf(pdf);
  expect(text.match(/An entry/g)).toHaveLength(100);
  expect(text).toMatch(/伏見稲荷大社[\s\S]+Start of notes[\s\S]+End of notes[\s\S]+Lunch[\s\S]+京都市/);
  expect(text).toMatch(/Sat 3 Apr 2027[\s\S]+Nothing planned yet/);
});
