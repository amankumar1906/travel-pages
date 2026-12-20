import { describe, expect, it } from "vitest";
import { bookingFileKind, looksLikeBooking } from "./booking";

describe("flight ticket uploads", () => {
  it("recognizes PDFs without a browser MIME type and still accepts screenshots", () => {
    expect(bookingFileKind({ name: "ticket.PDF", type: "", size: 9200 })).toBe("pdf");
    expect(bookingFileKind({ name: "pass", type: "application/pdf", size: 12_000_000 })).toBe("pdf");
    expect(bookingFileKind({ name: "pass.png", type: "image/png", size: 1000 })).toBe("image");
  });

  it("rejects empty, oversized or unsupported files before loading the renderer", () => {
    for (const size of [0, 12_000_001]) {
      expect(() => bookingFileKind({ name: "private.pdf", type: "application/pdf", size })).toThrow("12 MB");
    }
    expect(() => bookingFileKind({ name: "ticket.pdf", type: "application/html", size: 1 })).toThrow("Choose a PDF");
  });
});

describe("booking paste", () => {
  it.each([
    "Reservation confirmed at Maple Cafe on Friday",
    "Your booking is confirmed\nBoat tour, 2 April at 13:00\nConfirmation code: ABC-4455",
    "Flight BA123, 15:00 to London",
    "Confirmation #A6BB8",
    "Kyoto\nCheck-in Sat 14:00\nCheck-out Sun 10:00",
    "Train\n" + "details ".repeat(40),
  ])("isolates pasted travel details from chat history", text => expect(looksLikeBooking(text)).toBe(true));

  it.each(["Where can we get lunch?", "Find a better spot.\nSomewhere with vegetarian options.",
    "Should we make a reservation?", "Move my dinner to 19:30."])(
    "keeps questions editable", text => expect(looksLikeBooking(text)).toBe(false));
});
