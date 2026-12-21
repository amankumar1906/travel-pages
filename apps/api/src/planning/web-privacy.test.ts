import { expect, it } from "vitest";
import { webSafeContext } from "./web-privacy.ts";

const question = "Can I take photos inside this museum?";
const day = {
  date: "2027-04-06",
  stops: [{ name: "Getty Center", address: "1200 Getty Center Dr, Los Angeles, CA 90049", time: "14:00" }],
  overnight: { kind: "stay", name: "Hotel Carmel", address: "201 Broadway, Santa Monica, CA 90401" },
};
const board = JSON.stringify({ days: [day], context: { day: 0, stop: 0 } });

it.each([
  question, "Should I book a ticket?", "Do I need a passport to enter Japan?",
  "Is a reservation required?\nI can come on 2027-04-06 14:00 or 07/04/2027 11:00.",
  "Find a private tour for three.\nCan we get there by train?",
  "Is this on the way from Abode Bombay, Colaba, Mumbai, Maharashtra 400001, India?",
  "Do you know the cost of flight AA1234?", "Can I get a ticket now?",
  "Hotel: The Plaza, Fifth Avenue\nWhat are the lobby hours?",
])("keeps native search available for public questions (%s)", message => {
  expect(webSafeContext(message, board)).toBe(true);
});

it.each([
  "guest PNR AB5C8X", "reservation code ABC123", "booking ID ZD42K9", "record locator ABC123",
  "confirmation #ZD42K9", "Reservation: ZD42K9", "booking ref. AB5C8X", "ticket number 123-1234567890",
  "boarding pass for Alex", "passenger name Jane Doe", "Passport no. AB234567",
  "hotel contact jane@example.com", "my phone +1 (310) 555-0100", "card number 4111 1111 1111 1111",
  "look up https://host.example/private", "www.example.com/private", "ftp://private.example",
  "home address 123 Private Street", "my address is 32 Main Street", "private address: 12 Castle Road",
  "33.888891, -117.888888", "18.92395 72.8325", "token: xyz", "API_key: abc", "passcode 4321",
  "booking\nnumber 12345", "my reservation is AB123C", "booking AB123C", "example.org/private", "Home: 123 Main St",
])("withholds native search for private input or remembered text (%s)", text => {
  expect(webSafeContext(text, board)).toBe(false);
  const context = JSON.stringify({ days: [day], history: [{ role: "user", text: "Earlier message\n" + text }] });
  expect(webSafeContext(question, context)).toBe(false);
});

it("checks the full model context, including saved stops and trip memory", () => {
  for (const name of ["Home address", "Home", "My house", "Private meetup"]) {
    const days = [{ ...day, stops: [{ name, address: "123 Main St" }] }];
    expect(webSafeContext(question, JSON.stringify({ days }))).toBe(false);
  }
  const memory = { decisions: ["Our booking code is AB5C8X."] };
  expect(webSafeContext(question, JSON.stringify({ days: [day], memory }))).toBe(false);
});
