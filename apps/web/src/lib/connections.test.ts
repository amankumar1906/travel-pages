import { describe, expect, it } from "vitest";
import { fromTrip, toTrip } from "@itinerary/shared/editor";
import { boundedThread, emptyThread } from "./conversation";
import { connections, dismissConnection } from "./connections";

function trip(from = "Paris, France", to = "Rome, Italy") {
  return fromTrip({ title: "Week away", days: [
    { date: "2027-04-02", activities: [
      { name: "Walk", time: "19:30" }, { name: "Dinner", address: from, time: "23:00" },
    ] },
    { date: "2027-04-03", activities: [{ name: "Breakfast", address: to, time: "07:00" }] },
  ] });
}

describe("optional connections in review", () => {
  it("puts an apparent change of city ahead of ordinary gaps without editing the trip", () => {
    const doc = trip();
    const before = toTrip(doc);
    const result = connections(doc, emptyThread());
    expect(result).toMatchObject([
      { day: 0, kind: "overnight", text: "How will you get from Paris to Rome?" },
      { day: 0, kind: "travel", stop: 1 },
    ]);
    expect(toTrip(doc)).toEqual(before);
  });
});

describe("overnight context", () => {
  const abode = "Lansdowne House, M. B. Marg, Apollo Bunder, Colaba, Mumbai, Maharashtra 400001, India";
  const bandra = "Mount Mary Road, Bandra West, Mumbai";

  it.each([
    [abode, bandra], [bandra, abode],
    ["Mumbai, Maharashtra", "Bandra West, Mumbai"],
    ["Mumbai, Maharashtra, 400001, India", "Mumbai 400050, India"],
    ["Mumbai, MH 400 001, India", "Colaba, Mumbai"],
    ["Bengaluru, Karnataka-560001, India", "Bengaluru"],
    ["Maharashtra 400001, India", "Mumbai"],
    ["Old Delhi, Delhi 110006, India", "Delhi, India"],
  ])("does not mistake a state or postal code for a different city (%s and %s)", (from, to) => {
    expect(connections(trip(from, to), emptyThread())).toMatchObject([{ kind: "travel" }]);
  });

  it("keeps the hotel local when only the next stop is pinned", () => {
    const doc = trip(abode, bandra);
    doc.days[0].stops[1].name = "Abode Bombay";
    doc.days[1].stops[0].pin = { lat: 19.046, lon: 72.822, source: "auto" };
    expect(connections(doc, emptyThread())).toMatchObject([{ kind: "travel" }]);
  });

  it.each([false, true])("distinguishes two cities in one state with postal addresses (pinned %s)", pinned => {
    const doc = trip(abode, "Shaniwar Peth, Pune, Maharashtra 411030, India");
    if (pinned) {
      doc.days[0].stops[1].pin = { lat: 18.924, lon: 72.833, source: "auto" };
      doc.days[1].stops[0].pin = { lat: 18.519, lon: 73.855, source: "auto" };
    }
    expect(connections(doc, emptyThread())[0]).toMatchObject({
      kind: "overnight", text: "How will you get from Mumbai to Pune?",
    });
  });

  it.each([
    ["Paris", "Rome"],
    ["2 Rue Dauphine, Paris", "22 Via Veneto, Rome"],
    ["Café, 75001 Paris, France", "Colosseo, 00100 Rome, Italy"],
  ])("uses the place labels from %s and %s", (a, b) => {
    expect(connections(trip(a, b), emptyThread())[0].text).toBe("How will you get from Paris to Rome?");
  });

  it.each([
    ["Kyoto, Japan", "Tokyo, Japan", "Kyoto", "Tokyo"],
    ["Paris, France", "Marseille, France", "Paris", "Marseille"],
    ["Via Veneto, Rome, Italy", "Santa Lucia, Venice, Italy", "Rome", "Venice"],
  ])("retains a city change when %s and %s share a country", (a, b, from, to) => {
    expect(connections(trip(a, b), emptyThread())[0]).toMatchObject({
      kind: "overnight", text: `How will you get from ${from} to ${to}?`,
    });
  });

  it.each([
    ["Higashiyama Ward", "Okochi Sanso, Japan"],
    ["Pontocho, Kyoto", "Gion, Kyoto"],
    ["Pontocho, Kyoto, Japan", "Gion, Kyoto, Japan"],
    ["Taito Ward, Japan", "Minato Ward, Japan"],
    ["Tokyo, Japan", "Tokyo, JAPAN"],
    ["317 S Broadway, Downtown Los Angeles", "Japanese Village Plaza, Los Angeles"],
    ["12 Rue de Rivoli", "8 Rue des Rosiers"],
    ["Paris", "Paris, France"],
    ["Gion, Kyoto", "Kyoto, Japan"],
    ["Kyōto", "Kyoto"],
  ])("does not infer a city transfer from %s and %s", (a, b) => {
    expect(connections(trip(a, b), emptyThread())).toMatchObject([{ kind: "travel" }]);
  });

  it("keeps a local stay optional when adjacent pins have different city labels", () => {
    const doc = trip("Santa Monica, USA", "Los Angeles, USA");
    doc.days[0].stops[1].pin = { lon: -118.495, lat: 34.01, source: "auto" };
    doc.days[1].stops[0].pin = { lon: -118.247, lat: 34.05, source: "auto" };
    expect(connections(doc, emptyThread())).toMatchObject([{ kind: "travel" }]);
  });

  it("surfaces a long transfer even when state abbreviations obscure city names", () => {
    const doc = trip("100 Main St, Los Angeles, CA 90012, USA", "San Diego, CA");
    doc.days[0].stops[1].pin = { lon: -118.247, lat: 34.05, source: "auto" };
    doc.days[1].stops[0].pin = { lon: -117.161, lat: 32.716, source: "auto" };
    expect(connections(doc, emptyThread())[0]).toMatchObject({
      kind: "overnight", text: "How will you get from Los Angeles to San Diego?",
    });
  });

  it.each(["Overnight train", "Sleeper bus to Rome", "Red-eye flight", "Check in at the hotel"])(
    "respects an existing %s in the itinerary", name => {
      const doc = trip();
      doc.days[0].stops[1].name = name;
      expect(connections(doc, emptyThread()).some(item => item.kind === "overnight")).toBe(false);
    },
  );

  it("skips saved stays, overnight travel and gaps across empty or nonconsecutive dates", () => {
    const doc = trip();
    const hasNight = () => connections(doc, emptyThread()).some(item => item.kind === "overnight");
    doc.days[0].overnight = { kind: "stay", name: "Guesthouse" };
    expect(hasNight()).toBe(false);
    doc.days[0].overnight = { kind: "transit", mode: "flight" };
    expect(hasNight()).toBe(false);
    delete doc.days[0].overnight;
    doc.days[1].date = "2027-04-05";
    expect(hasNight()).toBe(false);
    doc.days[1].date = "2027-04-03";
    doc.days[1].stops = [];
    expect(hasNight()).toBe(false);
  });
});

describe("travel questions", () => {
  it("shows gaps with different stops, even without a time, but skips set modes and same locations", () => {
    const doc = trip();
    doc.days.splice(1);
    doc.days[0].stops[1].travel = { mode: "walk" };
    const stop = doc.days[0].stops[1];
    doc.days[0].stops.push(
      { key: "a", name: "Drinks", address: "20 Place Vendôme" },
      { key: "b", name: "Dessert", address: "20 Place Vendôme" },
    );
    expect(connections(doc, emptyThread())).toMatchObject([
      { kind: "travel", day: 0, stop: 2, text: "Dinner → Drinks" },
    ]);
    expect(stop.travel).toEqual({ mode: "walk" });
  });

  it("persists a single dismissal in the shared review without leaking addresses or changing the trip", () => {
    const doc = trip();
    const previous = { ...emptyThread(), turns: [{ question: "A", answer: "B" }] };
    const [first, other] = connections(doc, previous);
    const thread = boundedThread(dismissConnection(previous, first));
    expect(thread.dismissed.join("")).not.toContain("Paris");
    expect(thread.turns).toEqual(previous.turns);
    expect(connections(fromTrip(toTrip(doc)), thread)).toEqual([other]);
    expect(connections(doc, previous)).toHaveLength(2);
  });
});
