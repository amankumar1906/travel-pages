import { formatDayWithYear, formatRange, isDayCover, pluralDays, type Activity, type Travel, type Trip } from "@itinerary/schema";
import { PageSizes, PDFDocument, StandardFonts, rgb, type PDFPage } from "pdf-lib";
import { photos } from "@/components/editor/CoverPhoto";
import { pdfText, type TextLine } from "./pdf-text";

const [width, height] = PageSizes.A4;
const margin = 38;
const right = width - margin;
const column = margin + 80;
const rail = column - 16;
const top = 58;
const bottom = height - 58;
const headingHeight = 44;
const ink = rgb(0.1, 0.1, 0.09);
const body = rgb(0.2, 0.2, 0.19);
const muted = rgb(0.36, 0.36, 0.34);
const accent = rgb(0.64, 0.24, 0.15);
const rule = rgb(0.85, 0.84, 0.81);
const white = rgb(1, 1, 1);

function transport({ mode, minutes, km, source }: Travel): string {
  const name = {
    walk: "Walk", drive: "Drive", transit: "Transit", bike: "Bike",
    flight: "Flight", train: "Train", ferry: "Ferry",
  }[mode];
  return [
    name,
    minutes !== undefined && `${minutes} min`,
    km !== undefined && `${km} km`,
    source === "estimate" && "Estimated",
  ].filter(Boolean).join("   ·   ");
}

/** Use the original local photo or a validated upload, never an external trip URL. */
async function coverImage(pdf: PDFDocument, trip: Trip, bannerHeight: number, titleHeight: number) {
  const cover = trip.cover ?? trip.days.find(day => day.cover)?.cover ?? "alpine";
  if (cover === "plain" || !isDayCover(cover)) return;
  const photo = new Image();
  photo.src = cover.startsWith("data:") ? cover : photos[cover as keyof typeof photos].src;
  try {
    await photo.decode();
  } catch {
    // A damaged upload or an unavailable asset should not block the itinerary.
    return;
  }
  const canvas = document.createElement("canvas");
  canvas.width = 1800;
  canvas.height = Math.round(canvas.width * bannerHeight / (right - margin));
  const context = canvas.getContext("2d")!;
  const scale = Math.max(canvas.width / photo.naturalWidth, canvas.height / photo.naturalHeight);
  const w = scale * photo.naturalWidth;
  const h = scale * photo.naturalHeight;
  const position = cover === "alpine" ? 0.22 : 0.47;
  context.drawImage(photo, (canvas.width - w) / 2, (canvas.height - h) * position, w, h);
  const gradient = context.createLinearGradient(0, 0, 0, canvas.height);
  // Keep the first line legible even on a pale beach or a very tall title.
  const textTop = (bannerHeight - titleHeight - 48) / bannerHeight;
  gradient.addColorStop(0, textTop < 0.2 ? "#100d0b65" : "#100d0b08");
  gradient.addColorStop(textTop, "#100d0b80");
  gradient.addColorStop(1, "#100d0bb9");
  context.fillStyle = gradient;
  context.fillRect(0, 0, canvas.width, canvas.height);
  return pdf.embedJpg(canvas.toDataURL("image/jpeg", 0.92));
}

function stopCount(total: number) {
  return total === 1 ? "1 stop" : `${total} stops`;
}

function line(page: PDFPage, x: number, y: number, x2: number, y2: number) {
  page.drawLine({
    start: { x, y: height - y }, end: { x: x2, y: height - y2 }, thickness: 0.65, color: rule,
  });
}

/** A4 layout in points, with a cursor measured down from the top edge. */
async function itinerary(trip: Trip) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(trip.title);
  pdf.setCreator("Travel Pages");
  const regular = pdf.embedStandardFont(StandardFonts.Helvetica);
  const bold = pdf.embedStandardFont(StandardFonts.HelveticaBold);
  const serif = pdf.embedStandardFont(StandardFonts.TimesRoman);
  const text = pdfText(pdf, regular, bold);
  const dates = trip.days.map(day => day.date).sort();
  const range = formatRange(dates[0], dates[dates.length - 1]);
  const total = trip.days.reduce((sum, day) => sum + day.activities.length, 0);
  const summary = `${pluralDays(trip.days.length)}   /   ${stopCount(total)}`;

  function newPage() {
    const page = pdf.addPage(PageSizes.A4);
    page.drawSvgPath("M0 4 L5 2 V14 L0 16 Z M6 2 L11 4 V16 L6 14 Z M12 4 L17 2 V14 L12 16 Z", {
      x: margin, y: height - 22, color: ink,
    });
    page.drawText("Travel Pages", { x: margin + 23, y: height - 35, font: bold, size: 11, color: ink });
    page.drawText(summary, {
      x: right - regular.widthOfTextAtSize(summary, 10), y: height - 34, font: regular, size: 10, color: muted,
    });
    return page;
  }

  let page = newPage();
  let y = top;
  const title = trip.title.replace(/\s+/g, " ");
  const titleLines = (size: number) => text.lines(
    title, { font: serif, size, color: ink, leading: size * 1.15 }, right - margin - 42,
  );
  let titles = titleLines(34);
  if (titles.length > 1) titles = titleLines(26);
  if (titles.length > 2) titles = titleLines(19);
  const titleHeight = titles.length * titles[0].leading;
  const bannerHeight = Math.max(143, titleHeight + 60);
  const photo = await coverImage(pdf, trip, bannerHeight, titleHeight);
  const titleX = photo ? margin + 21 : margin;
  if (photo) {
    page.drawImage(photo, { x: margin, y: height - y - bannerHeight, width: right - margin, height: bannerHeight });
    y += bannerHeight - titleHeight - 48;
  }
  for (const title of titles) {
    y += title.leading;
    await text.draw(page, { ...title, color: photo ? white : ink }, titleX, y);
  }
  page.drawText(range, {
    x: titleX, y: height - y - 23, font: regular, size: 11, color: photo ? white : muted,
  });
  if (!photo) line(page, margin, y + 39, right, y + 39);
  y += photo ? 66 : 57;

  function stopLines(stop: Activity, index: number) {
    const w = right - column;
    const lines: TextLine[] = [];
    if (index > 0 && stop.travel) {
      lines.push(...text.lines(transport(stop.travel), { font: regular, size: 10, color: accent, leading: 21 }, w));
    }
    const start = lines.length;
    lines.push(...text.lines(stop.name, { font: bold, size: 12.5, color: ink, leading: 17 }, w));
    if (stop.address) lines.push(...text.lines(stop.address, { font: regular, size: 10.5, color: muted, leading: 15 }, w));
    if (stop.notes) lines.push(...text.lines(stop.notes, { font: regular, size: 11, color: body, leading: 15 }, w));
    return { start, lines, time: stop.time ?? "Anytime", height: lines.reduce((sum, l) => sum + l.leading, 12) };
  }

  for (const [dayIndex, day] of trip.days.entries()) {
    const stops = day.activities.map(stopLines);
    const night = day.overnight;
    if (night) {
      // Reuse the stop layout for wrapping, Unicode and pagination, without
      // counting a night's stay or transit as another sightseeing stop.
      const row = night.kind === "transit" ? { name: transport(night) } : {
        name: night.name,
        address: night.address,
        notes: [
          night.arrival && "Arrival · " + transport({ mode: night.arrival }),
          night.departure && "Next morning · " + transport({ mode: night.departure }),
        ].filter(Boolean).join("   /   "),
      };
      stops.push({ ...stopLines(row, 0), time: "Overnight" });
    }
    const dayHeight = stops.reduce((sum, s) => sum + s.height, headingHeight);
    const capacity = bottom - top - headingHeight;
    let lastDot: number | undefined;

    function dayHeading(continued = false) {
      const label = continued ? "Continued" : stopCount(day.activities.length);
      page.drawText(`DAY ${dayIndex + 1}`, { x: margin, y: height - y - 17, font: bold, size: 10.5, color: accent });
      page.drawText(formatDayWithYear(day.date), { x: column, y: height - y - 18, font: serif, size: 20, color: ink });
      page.drawText(label, {
        x: right - regular.widthOfTextAtSize(label, 10), y: height - y - 17, font: regular, size: 10, color: muted,
      });
      line(page, margin, y + 29, right, y + 29);
      y += headingHeight;
      lastDot = undefined;
    }

    function continueDay() {
      page = newPage();
      y = top;
      dayHeading(true);
    }

    // Keep short days intact and always put a heading with its first stop.
    const first = stops[0]?.height ?? 30;
    const needed = dayHeight < capacity / 2 && stops.length ? dayHeight : headingHeight + Math.min(first, 115);
    if (y + needed > bottom) {
      page = newPage();
      y = top;
    }
    dayHeading();
    if (!stops.length) {
      page.drawText("Nothing planned yet.", { x: column, y: height - y - 12, font: regular, size: 11, color: muted });
      y += 30;
    }

    for (const [index, stop] of stops.entries()) {
      const keep = stop.height <= capacity ? stop.height : 80;
      if (index && y + keep > bottom) continueDay();
      for (const [i, part] of stop.lines.entries()) {
        if (y + part.leading > bottom) {
          continueDay();
          const label = index === day.activities.length ? "Overnight" : `Stop ${index + 1}`;
          page.drawText(label, { x: margin, y: height - y - 11, font: regular, size: 10, color: muted });
        }
        if (i === stop.start) {
          const dot = y + 8;
          page.drawText(stop.time, { x: margin, y: height - dot - 4, font: bold, size: 10.5, color: body });
          if (lastDot !== undefined) line(page, rail, lastDot + 5, rail, dot - 5);
          page.drawCircle({ x: rail, y: height - dot, size: 3.1, color: accent });
          lastDot = dot;
        }
        await text.draw(page, part, column, y + part.size);
        y += part.leading;
      }
      y += 12;
    }
    y += 15;
  }

  const pages = pdf.getPages();
  for (const [index, sheet] of pages.entries()) {
    const number = `${index + 1}  /  ${pages.length}`;
    line(sheet, margin, height - 45, right, height - 45);
    sheet.drawText(range, { x: margin, y: 27, size: 9, font: regular, color: muted });
    sheet.drawText(number, { x: right - bold.widthOfTextAtSize(number, 9), y: 27, size: 9, font: bold, color: muted });
  }
  return pdf.save();
}

/** Download the current snapshot directly, including edits still being saved. */
export async function exportPdf(trip: Trip): Promise<void> {
  const bytes = await itinerary(trip);
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  const name = trip.title.replace(/[\p{Cc}\\/:*?"<>|]+/gu, " ").trim();
  // A title can contain 120 multibyte characters. Stay below filename limits.
  const short = new TextEncoder().encode(name).length > 240 ? Array.from(name).slice(0, 60).join("") : name;
  link.download = `${short || "Travel Pages"}.pdf`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
