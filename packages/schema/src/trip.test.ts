import { describe, expect, it } from "vitest";
import { buildTrip, COVER_IDS, LIMITS, normalizeTime, parseTrip, parseTripJson, samePin, TRAVEL_MODES } from "./trip.ts";

const EXAMPLE = `{"title":"Lisbon","days":[{"date":"2027-05-15","activities":[
  {"name":"Lunch","time":"13:00","address":"Market Hall","notes":"Meet outside"}
]},{"date":"2027-05-16","activities":[]}]}`;

function issuesOf(value: unknown) {
  const result = parseTrip(value);
  if (result.ok) throw new Error("expected the trip to be rejected");
  return result.issues;
}

describe("parseTripJson", () => {
  it("accepts the agent handoff example unchanged", () => {
    const result = parseTripJson(EXAMPLE);
    expect(result).toEqual({
      ok: true,
      trip: {
        title: "Lisbon",
        days: [
          {
            date: "2027-05-15",
            activities: [
              { name: "Lunch", time: "13:00", address: "Market Hall", notes: "Meet outside" },
            ],
          },
          { date: "2027-05-16", activities: [] },
        ],
      },
    });
  });

  it("reports text that is not JSON, and where it stops making sense", () => {
    const result = parseTripJson('{"title":"Lisbon",');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toHaveLength(1);
      expect(result.issues[0].path).toBe("");
      expect(result.issues[0].message).toBe(
        "This is not valid JSON. The text ends before the JSON is complete.",
      );
      expect(result.issues[0].offset).toBe(18);
    }
  });

  it("finds the fault on a later line", () => {
    const text = '{\n  "title": "Lisbon",\n  "days": [oops]\n}';
    const result = parseTripJson(text);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(text.slice(result.issues[0].offset!, result.issues[0].offset! + 4)).toBe("oops");
      expect(result.issues[0].message).toBe(
        'This is not valid JSON. Something is wrong at line 3, column 12, near "oops]\\n}".',
      );
    }
  });

  it("accepts JSON inside a Markdown code fence", () => {
    const fenced = "```json\n" + EXAMPLE + "\n```\n";
    const result = parseTripJson(fenced);
    expect(result.ok && result.trip.title).toBe("Lisbon");
    expect(parseTripJson("```\n" + EXAMPLE + "\n```").ok).toBe(true);
  });

  it("points into the original text when fenced JSON is broken", () => {
    const text = '```json\n{"title": nope}\n```';
    const result = parseTripJson(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(text.slice(result.issues[0].offset!, result.issues[0].offset! + 4)).toBe("nope");
  });

  it("asks for a paste when the text is blank", () => {
    expect(parseTripJson("  \n")).toEqual({
      ok: false,
      issues: [{ path: "", message: "Paste the itinerary JSON first." }],
    });
  });
});

describe("parseTrip", () => {
  it("keeps days and activities in the order given", () => {
    const result = parseTrip({
      title: "Out of order",
      days: [
        { date: "2027-05-16", activities: [{ name: "Dinner", time: "20:00" }, { name: "Coffee", time: "08:00" }, { name: "Wander" }] },
        { date: "2027-05-15", activities: [] },
      ],
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.trip.days.map((day) => day.date)).toEqual(["2027-05-16", "2027-05-15"]);
      expect(result.trip.days[0].activities.map((a) => a.name)).toEqual(["Dinner", "Coffee", "Wander"]);
    }
  });

  it("treats time, address and notes as optional", () => {
    const result = parseTrip({
      title: "Minimal",
      days: [{ date: "2027-05-15", activities: [{ name: "Walk" }] }],
    });
    expect(result).toEqual({
      ok: true,
      trip: { title: "Minimal", days: [{ date: "2027-05-15", activities: [{ name: "Walk" }] }] },
    });
  });

  it("drops blank and null optional fields and trims text", () => {
    const result = parseTrip({
      title: "  Lisbon  ",
      days: [
        { date: "2027-05-15", activities: [{ name: " Lunch ", time: null, address: "  ", notes: " Bring cash " }] },
      ],
    });
    expect(result).toEqual({
      ok: true,
      trip: {
        title: "Lisbon",
        days: [{ date: "2027-05-15", activities: [{ name: "Lunch", notes: "Bring cash" }] }],
      },
    });
  });

  it("normalises loose times to HH:MM", () => {
    const result = parseTrip({
      title: "Times",
      days: [{ date: "2027-05-15", activities: [{ name: "A", time: "9:05" }, { name: "B", time: "13:00:00" }] }],
    });
    expect(result.ok && result.trip.days[0].activities.map((a) => a.time)).toEqual(["09:05", "13:00"]);
  });

  it("points to a missing title", () => {
    expect(issuesOf({ days: [{ date: "2027-05-15", activities: [] }] })).toEqual([
      { path: "title", message: "Add a title for the trip." },
    ]);
  });

  it("points to an activity without a name", () => {
    expect(
      issuesOf({
        title: "Lisbon",
        days: [
          { date: "2027-05-15", activities: [{ name: "Lunch" }] },
          { date: "2027-05-16", activities: [{ name: "Tram" }, { time: "10:00" }, { name: "  " }] },
        ],
      }),
    ).toEqual([
      { path: "days[1].activities[1].name", message: "Add a name for this activity." },
      { path: "days[1].activities[2].name", message: "Add a name for this activity." },
    ]);
  });

  it("points to a bad date and a missing date", () => {
    expect(
      issuesOf({
        title: "Lisbon",
        days: [{ date: "15 May 2027", activities: [] }, { activities: [] }, { date: "2027-02-30", activities: [] }],
      }),
    ).toEqual([
      { path: "days[0].date", message: '"15 May 2027" is not a calendar date. Write it as YYYY-MM-DD, like 2027-05-15.' },
      { path: "days[1].date", message: "Add a date for this day, written YYYY-MM-DD." },
      { path: "days[2].date", message: '"2027-02-30" is not a calendar date. Write it as YYYY-MM-DD, like 2027-05-15.' },
    ]);
  });

  it("points to a bad time", () => {
    expect(
      issuesOf({ title: "Lisbon", days: [{ date: "2027-05-15", activities: [{ name: "Lunch", time: "1pm" }] }] }),
    ).toEqual([
      { path: "days[0].activities[0].time", message: '"1pm" is not a time. Use 24-hour HH:MM, like 13:00, or leave it out.' },
    ]);
  });

  it("names fields it does not know instead of dropping them", () => {
    expect(
      issuesOf({
        title: "Lisbon",
        currency: "EUR",
        days: [{ date: "2027-05-15", stops: [], activities: [{ name: "Lunch", location: "Market Hall" }] }],
      }),
    ).toEqual([
      { path: "days[0].activities[0].location", message: '"location" is not a field here. The fields are name, time, address, pin, notes and travel.' },
      { path: "days[0].stops", message: '"stops" is not a field here. The fields are date, cover, activities and overnight.' },
      { path: "currency", message: '"currency" is not a field here. The fields are title, cover and days.' },
    ]);
  });

  it("lists problems in the order the document reads", () => {
    expect(
      issuesOf({
        extra: true,
        days: [
          { date: "2027-05-15", activities: [{ name: "A", time: "late", notes: 5 }, {}] },
          { activities: "none" },
        ],
      }).map((issue) => issue.path),
    ).toEqual([
      "title",
      "days[0].activities[0].time",
      "days[0].activities[0].notes",
      "days[0].activities[1].name",
      "days[1].date",
      "days[1].activities",
      "extra",
    ]);
  });

  it("requires the days list and at least one day", () => {
    expect(issuesOf({ title: "Lisbon" })).toEqual([
      { path: "days", message: 'Add a "days" list with one entry per day.' },
    ]);
    expect(issuesOf({ title: "Lisbon", days: [] })).toEqual([
      { path: "days", message: "Add at least one day." },
    ]);
    expect(issuesOf({ title: "Lisbon", days: [{ date: "2027-05-15" }] })).toEqual([
      { path: "days[0].activities", message: 'Add an "activities" list. Use [] for a day with nothing planned.' },
    ]);
  });

  it("rejects values that are not an itinerary object", () => {
    for (const value of [null, "Lisbon", 42, [{ title: "Lisbon" }]]) {
      expect(issuesOf(value)).toEqual([
        { path: "", message: 'The itinerary must be a JSON object with "title" and "days".' },
      ]);
    }
  });

  it("enforces size limits", () => {
    const tooMany = Array.from({ length: LIMITS.days + 1 }, () => ({ date: "2027-05-15", activities: [] }));
    expect(issuesOf({ title: "Long", days: tooMany })).toEqual([
      { path: "days", message: `A trip can hold up to ${LIMITS.days} days.` },
    ]);
    expect(issuesOf({ title: "x".repeat(LIMITS.title + 1), days: [{ date: "2027-05-15", activities: [] }] })).toEqual([
      { path: "title", message: `The title is longer than ${LIMITS.title} characters.` },
    ]);
  });
});

describe("overnights between days", () => {
  it("allows a pin for accommodation only", () => {
    const trip = buildTrip("Weekend", "2027-05-15", "2027-05-16");
    const pin = { lat: 38.7, lon: -9.1, source: "manual" } as const;
    trip.days[0].overnight = { kind: "stay", name: "Apartment", pin };
    expect(parseTripJson(JSON.stringify(trip))).toStrictEqual({ ok: true, trip });
    trip.days[0].overnight.pin = { ...pin, lon: -181 };
    expect(issuesOf(trip)[0].path).toEqual("days[0].overnight.pin.lon");
    Object.assign(trip.days[0], { overnight: { kind: "transit", mode: "train", pin } });
    expect(issuesOf(trip)[0].path).toEqual("days[0].overnight.pin");
  });

  it("keeps only nights between days, trims the place, and never changes the input", () => {
    const trip = buildTrip("Portugal", "2027-05-15", "2027-05-16");
    trip.days[0].overnight = { kind: "stay", name: " Casa do Sol ", address: " " };
    trip.days[1].overnight = { kind: "transit", mode: "flight" };
    const result = parseTrip(trip);
    expect(result.ok && result.trip.days[0].overnight).toStrictEqual({ kind: "stay", name: "Casa do Sol" });
    expect(result.ok && result.trip.days[1]).not.toHaveProperty("overnight");
    expect(trip.days[1].overnight).toEqual({ kind: "transit", mode: "flight" });
  });

  it("points to an invalid overnight field on the correct night", () => {
    const trip = buildTrip("Portugal", "2027-05-15", "2027-05-16");
    const invalid = [
      [{ kind: "stay", name: "  " }, "name"],
      [{ kind: "stay", name: "Inn", address: "y".repeat(LIMITS.address + 1) }, "address"],
      [{ kind: "stay", name: "Inn", arrival: "zipline" }, "arrival"],
      [{ kind: "transit", mode: "train", name: "Inn" }, "name"],
      [{ kind: "transit" }, "mode"],
    ] as const;
    for (const [overnight, field] of invalid) {
      const days = [{ ...trip.days[0], overnight }, trip.days[1]];
      expect(issuesOf({ ...trip, days })[0].path).toBe("days[0].overnight." + field);
    }
  });

  it("preserves accommodation and overnight transport separately from the activities", () => {
    const trip = buildTrip("Portugal", "2027-05-15", "2027-05-17");
    trip.days[0].overnight = {
      kind: "stay", name: "Casa do Sol", address: "Baixa, Lisbon", arrival: "walk", departure: "drive",
    };
    trip.days[1].overnight = { kind: "transit", mode: "train" };
    expect(parseTripJson(JSON.stringify(trip))).toStrictEqual({ ok: true, trip });
  });
});

describe("location pins", () => {
  const withPin = (pin: unknown) => ({
    title: "Trip", days: [{ date: "2027-05-15", activities: [{ name: "Meet here", pin }] }],
  });

  it("keeps precise coordinates, including zero, even without a street address", () => {
    for (const pin of [
      { lat: 0, lon: 0, source: "manual" },
      { lat: -90, lon: 180, source: "search" },
      { lat: 90, lon: -180, source: "auto" },
      { lat: 38.71234567, lon: -9.1234567, source: "search" },
    ]) {
      const trip = withPin(pin);
      expect(parseTripJson(JSON.stringify(trip))).toStrictEqual({ ok: true, trip });
    }
  });

  it("requires both numbers to be finite and in range, and a known source", () => {
    const pin = { lat: 0, lon: 0, source: "manual" };
    for (const invalid of [
      null, {}, { lat: 0, lon: 0 }, { ...pin, source: "guessed" }, { ...pin, lat: 90.1 },
      { ...pin, lon: -181 }, { ...pin, lat: "10" }, { ...pin, lat: Infinity }, { ...pin, lon: NaN },
    ]) {
      expect(issuesOf(withPin(invalid))[0].path).toMatch(/^days\[0\]\.activities\[0\]\.pin\b/);
    }
    expect(issuesOf(withPin({ ...pin, label: "extra" }))).toEqual([{
      path: "days[0].activities[0].pin.label",
      message: '"label" is not a field here. The fields are lat, lon and source.',
    }]);
  });

  it("compares each field regardless of JSON key order", () => {
    const pin = { lat: 0, lon: 3, source: "auto" } as const;
    expect(samePin(pin, { lon: 3, source: "auto", lat: 0 })).toBe(true);
    expect(samePin(pin, { ...pin, source: "manual" })).toBe(false);
    expect(samePin(pin, undefined)).toBe(false);
    expect(samePin()).toBe(true);
  });
});

describe("travel between stops", () => {
  const tripWithLeg = (travel: unknown) => ({
    title: "Lisbon",
    days: [{ date: "2027-05-15", activities: [{ name: "Lunch" }, { name: "Alfama", travel }] }],
  });

  it("preserves a mode alone or with time, distance and provenance", () => {
    for (const travel of [
      ...TRAVEL_MODES.map((mode) => ({ mode })),
      { mode: "walk", minutes: 12, km: 0.8, source: "estimate" },
      { mode: "drive", km: 4.1, source: "route" },
      { mode: "train", minutes: 20, source: "manual" },
    ]) {
      const trip = tripWithLeg(travel);
      expect(parseTripJson(JSON.stringify(trip))).toEqual({ ok: true, trip });
    }
  });

  it("starts each day without travel and leaves the input untouched", () => {
    const travel = { mode: "bike" };
    const { title, days } = tripWithLeg(travel);
    const trip = { title, days: days.concat({ date: "2027-05-16", activities: [{ name: "Breakfast", travel }] }) };
    const result = parseTrip(trip);
    expect(result.ok && result.trip.days[1].activities[0]).toStrictEqual({ name: "Breakfast" });
    expect(trip.days[1].activities[0]).toHaveProperty("travel", travel);
  });

  it("identifies unsupported fields and malformed values on the travel object", () => {
    const path = "days[0].activities[1].travel";
    const issues = issuesOf(tripWithLeg({
      mode: "bus", minutes: -1, km: -0.5, source: "guessed", cost: 5,
    }));
    expect(issues.map((issue) => issue.path)).toEqual(
      ["mode", "minutes", "km", "source", "cost"].map((key) => path + "." + key),
    );
    expect(issues.at(-1)?.message).toBe('"cost" is not a field here. The fields are mode, minutes, km and source.');
    expect(issuesOf(tripWithLeg("walk"))[0].path).toBe(path);
    expect(issuesOf(tripWithLeg({}))[0].path).toBe(path + ".mode");
    for (const minutes of ["10", 1.5, Infinity]) {
      expect(issuesOf(tripWithLeg({ mode: "walk", minutes }))[0].path).toBe(path + ".minutes");
    }
    for (const km of ["1 km", NaN, Infinity]) {
      expect(issuesOf(tripWithLeg({ mode: "walk", km }))[0].path).toBe(path + ".km");
    }
  });
});

describe("trip covers", () => {
  const withCover = (cover: unknown) => ({
    title: "Lisbon",
    cover,
    days: [{ date: "2027-05-15", activities: [] }],
  });
  const webp = "data:image/webp;base64,UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAUAmJaQAA3AA/vfwgAA=";
  const jpeg = "data:image/jpeg;base64,/9j/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAAAP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/ALKAD//Z";

  it("keeps built-in covers and inline JPEG and WebP images in pasted trips", () => {
    for (const cover of [...COVER_IDS, jpeg, webp]) {
      const trip = withCover(cover);
      expect(parseTripJson(JSON.stringify(trip))).toEqual({ ok: true, trip });
    }
  });

  it("rejects unknown IDs, external URLs, invalid base64 and mismatched image signatures", () => {
    for (const cover of [
      null, 42, "", "unknown", "https://example.org/photo.jpeg",
      "data:image/svg+xml;base64,PHN2Zy8+", "data:image/jpeg;base64,SGVsbG8=",
      jpeg.replace("jpeg", "webp"), webp.replace("webp", "jpeg"),
      webp.slice(0, -1), webp + "\n", jpeg.replace("2wBD", "!!!?"),
    ]) {
      expect(issuesOf(withCover(cover)), String(cover)).toMatchObject([{ path: "cover" }]);
    }
  });

  it("counts the full data URL toward the per-cover limit", () => {
    const prefix = "data:image/jpeg;base64,";
    const byteLimit = Math.floor((LIMITS.cover - prefix.length) / 4) * 3;
    const image = (size: number) => prefix + btoa("\xff\xd8\xff" + "a".repeat(size - 5) + "\xff\xd9");
    expect(parseTrip(withCover(image(byteLimit))).ok).toBe(true);
    expect(issuesOf(withCover(image(byteLimit + 1)))).toMatchObject([{ path: "cover" }]);
  });

  it("preserves and validates legacy day covers independently of the trip cover", () => {
    const days = [{ date: "2027-05-15", cover: webp, activities: [] }];
    for (const trip of [{ title: "Lisbon", days }, { title: "Lisbon", cover: "coast", days }]) {
      expect(parseTripJson(JSON.stringify(trip))).toEqual({ ok: true, trip });
    }
    expect(issuesOf({
      title: "Lisbon",
      cover: "unknown",
      days: [{ ...days[0], cover: "https://example.org/photo.jpeg" }],
    }).map((issue) => issue.path)).toEqual(["cover", "days[0].cover"]);
  });
});

describe("normalizeTime", () => {
  it("pads hours and drops seconds", () => {
    expect(normalizeTime("7:30")).toBe("07:30");
    expect(normalizeTime("23:59:59")).toBe("23:59");
  });

  it("rejects times outside the clock", () => {
    for (const value of ["24:00", "12:60", "noon", "1pm", "13.00", ""]) {
      expect(normalizeTime(value), value).toBeNull();
    }
  });
});

describe("buildTrip", () => {
  it("makes one empty day per date, both ends included", () => {
    expect(buildTrip("  Lisbon ", "2027-05-15", "2027-05-17")).toEqual({
      title: "Lisbon",
      days: [
        { date: "2027-05-15", activities: [] },
        { date: "2027-05-16", activities: [] },
        { date: "2027-05-17", activities: [] },
      ],
    });
  });

  it("produces a trip the schema accepts", () => {
    expect(parseTrip(buildTrip("Lisbon", "2027-05-15", "2027-05-16")).ok).toBe(true);
  });
});
