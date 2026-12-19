import { MAX_CHAT_IMAGE_CHARS } from "./chat";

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

export async function screenshot(file: File) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 12_000_000) {
    throw new Error("Choose a PNG, JPEG or WebP screenshot under 12 MB.");
  }
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) throw new Error("Couldn’t read the screenshot. Try a different file.");
  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Couldn’t prepare this image. Paste the booking text instead.");
    // Flatten transparency and discard file metadata before transmission.
    const longest = Math.max(bitmap.width, bitmap.height);
    for (const edge of [1800, 1440, 1080, 840]) {
      const ratio = Math.min(1, edge / longest);
      canvas.width = Math.max(1, Math.round(bitmap.width * ratio));
      canvas.height = Math.max(1, Math.round(bitmap.height * ratio));
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL("image/jpeg", 0.86);
      if (url.startsWith("data:image/jpeg;") && url.length <= MAX_CHAT_IMAGE_CHARS) return url;
    }
    throw new Error("Crop the screenshot to just the booking and try again.");
  } finally {
    bitmap.close();
  }
}
