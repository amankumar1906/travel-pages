import { MAX_CHAT_IMAGE_CHARS } from "@itinerary/shared/chat";

// Keep a short question editable. Route pasted confirmations and long
// sequences of travel details through the one-turn attachment channel.
export function looksLikeBooking(raw: string) {
  const text = raw.trim();
  const multiline = /[\r\n]/.test(text);
  return text.length > 1600 || (multiline && (text.length > 180 ||
    /\b(booking|check[- ]?(in|out)|reserv[ae]|itinerary|flight|arrival|departure|ticket|confirm|boarding|hotel|pnr)/i.test(text))) ||
    /\b(?:booking|reservation|confirmation|passenger|ticket|flight)\s*(?:[:#]|(?:number|ref(?:erence)?|code|id|no\.?|confirmed|is confirmed)\b)|\bpnr\s*[:#]/i.test(text) ||
    /\b(?:booking|reservation|confirmed|check[- ]?in|flight)\b.*\d/i.test(text);
}

export function bookingFileKind(file: Pick<File, "type" | "size" | "name">) {
  if (!file.size || file.size > 12_000_000) throw new Error("Choose a ticket or screenshot up to 12 MB.");
  if (file.type === "application/pdf" || (!file.type && /\.pdf$/i.test(file.name))) return "pdf";
  if (/^image\/(png|jpeg|webp)$/.test(file.type)) return "image";
  throw new Error("Choose a PDF, PNG, JPEG or WebP file.");
}

// Flatten transparency and discard file metadata before transmission. PDF
// pages and screenshots both use the existing single-image booking channel.
function jpeg(source: ImageBitmap | HTMLCanvasElement) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn’t prepare this image. Paste the booking text instead.");
  const longest = Math.max(source.width, source.height);
  for (const edge of [1800, 1440, 1080, 840]) {
    const ratio = Math.min(1, edge / longest);
    canvas.width = Math.max(1, Math.round(source.width * ratio));
    canvas.height = Math.max(1, Math.round(source.height * ratio));
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.86);
    if (url.startsWith("data:image/jpeg;") && url.length <= MAX_CHAT_IMAGE_CHARS) return url;
  }
  throw new Error("Crop a screenshot to just the booking and try again.");
}

export async function screenshot(file: File) {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("Couldn’t read the screenshot. Try a different file.");
  try {
    return jpeg(bitmap);
  } finally {
    bitmap.close();
  }
}

/** Only the requested page is rasterized. No original file, hidden text or metadata is uploaded. */
export async function ticketPage(file: File, number: number, signal: AbortSignal) {
  const pdf = await import("pdfjs-dist");
  pdf.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href;
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  const loading = pdf.getDocument({
    data, useWorkerFetch: false, useWasm: false, stopAtErrors: true,
    maxImageSize: 20_000_000, canvasMaxAreaInBytes: 16_000_000, verbosity: 0,
  });
  let rendering: import("pdfjs-dist").RenderTask | undefined;
  function cancel() {
    rendering?.cancel();
    void loading.destroy().catch(() => {});
  }
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const documentPdf = await loading.promise;
    const page = await documentPdf.getPage(number);
    signal.throwIfAborted();
    const size = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: 1800 / Math.max(size.width, size.height) });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    rendering = page.render({ canvas, viewport });
    await rendering.promise;
    return { image: jpeg(canvas), total: documentPdf.numPages };
  } catch (cause) {
    if (cause instanceof pdf.PasswordException) {
      throw new Error("This PDF is password protected. Attach a screenshot of the flight details instead.", { cause });
    }
    throw new Error("Couldn’t open this PDF. Try a screenshot or paste the flight details.", { cause });
  } finally {
    signal.removeEventListener("abort", cancel);
    if (!signal.aborted) await loading.destroy();
  }
}
