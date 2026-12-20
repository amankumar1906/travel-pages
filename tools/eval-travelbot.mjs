// Operator command: OPS_TOKEN=… node tools/eval-travelbot.mjs <origin> [deployed git revision]
// The fixtures are independent so a failed outline doesn't prevent testing the planner.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { changeSchema, opsRunSchema, planSchema } from "@itinerary/schema";

const beach = [
  ["Will Rogers State Beach", "17000 Pacific Coast Highway, Pacific Palisades, CA", "10:00", 34.036, -118.54],
  ["Santa Monica Beach", "Santa Monica State Beach, Santa Monica, CA", "11:30", 34.010, -118.50],
  ["Santa Monica Pier", "200 Santa Monica Pier, Santa Monica, CA", "13:30", 34.009, -118.497],
].map(([name, address, time, lat, lon], i) => ({
  name, address, time, pin: { lat, lon, source: "auto" },
  ...(i && { travel: { mode: i === 1 ? "drive" : "walk", minutes: 15, source: "estimate" } }),
}));
const beachChat = { task: "chat", history: [], days: [{ date: "2026-12-25", stops: beach }] };
const brief = { task: "brief", today: "2026-12-20", turns: [] };
const bookingCode = "ZD42K9";

export const scenarios = {
  la_dates: { ...brief, message: "Los Angeles from December 25 to December 30" },
  clarification: { ...brief, message: "Plan a visit to Los Angeles. I enjoy food and museums." },
  la_draft: {
    task: "draft", from: 0, previous: [],
    plan: {
      title: "Three days in Los Angeles", start: "2027-04-02", end: "2027-04-04", cover: "coast",
      preferences: "Relaxed sightseeing in Los Angeles, California. Three well-known stops per day, with ample time for walking or driving between them. No transit.",
      headings: ["Santa Monica and Venice", "Hollywood and Griffith Park", "Downtown Los Angeles museums and architecture"],
    },
  },
  park_swap: {
    ...beachChat, context: { day: 0, stop: 1 },
    message: "Replace Santa Monica Beach with Tongva Park, 1615 Ocean Avenue, Santa Monica, CA, keeping the same time. Please propose the change.",
  },
  flight: {
    task: "chat", history: [],
    days: [
      { date: "2027-04-01", stops: [] },
      { date: "2027-04-02", stops: [{ name: "Dinner in Osaka", time: "20:00" }] },
    ],
    message: "Add my flight arrival using the local landing date and time at the destination airport.",
    bookingText: "PNR " + bookingCode + "\nSFO to Osaka Kansai International (KIX)\nDeparture April 1, 2027 at 11:30 local\nArrival April 2, 2027 at 16:00 local (+1)",
  },
  detour: {
    ...beachChat,
    message: "Compare driving directly from Will Rogers State Beach to Santa Monica Pier with driving via the saved Santa Monica Beach stop. Check both routes and tell me if it's a detour. Don't change my plan.",
  },
};

function minute(time) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN;
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
}

function gradeDraft(days) {
  if (days.length !== 3 || days.some((day, i) => day.index !== i)) return "Expected three days in order";
  for (const { activities, checks } of days) {
    if (!Array.isArray(activities) || activities.length < 2) return "A day needs at least two stops";
    if (checks?.conflicts !== 0) return "Schedule verification absent or a conflict remains";
    let measured = false;
    let previous;
    for (const { time, pin, travel } of activities) {
      if (pin?.source !== "auto" || !Number.isFinite(pin.lat) || !Number.isFinite(pin.lon) ||
          pin.lat < 33.7 || pin.lat > 34.4 || pin.lon < -118.9 || pin.lon > -117.9) return "Missing pin or outside LA";
      const start = minute(time);
      if (!Number.isFinite(start)) return "Invalid local time";
      if (previous !== undefined) {
        if (!Number.isInteger(travel?.minutes) || travel.minutes < 1 || start - previous <= travel.minutes) {
          return "Travel time missing or no time left to visit";
        }
        if (travel.source === "route" && ["walk", "drive"].includes(travel.mode)) measured = true;
      }
      previous = start;
    }
    if (!measured) return "No measured route on a day";
  }
  return null;
}

// A reason indicates a mismatch. Grade facts from structured events, independent
// of how the assistant phrases an answer. Never publish the events themselves.
export function grade(scenario, events) {
  const { result, change } = events.at(-1);
  switch (scenario) {
    case "la_dates": {
      const plan = result?.plan;
      if (!planSchema.safeParse(plan).success || !/\b(Los Angeles|L\.?A)\b/i.test(plan.title) ||
          plan.start !== "2026-12-25" || plan.end !== "2026-12-30") return "Wrong destination or dates";
      return new Set(plan.headings.map(s => s.trim().toLowerCase())).size === 6 ? null : "Expected six distinct headings";
    }
    case "clarification":
      return result?.plan === null && /[?]|\b(share|tell me|provide|let me know)\b/i.test(result.answer) &&
        /\b(dates?|when|month|year|time of year|travel window|days?)\b/i.test(result.answer)
        ? null : "Expected a request for dates before planning";
    case "la_draft":
      return gradeDraft(events.filter(event => event.type === "day"));
    case "park_swap":
      if (!changeSchema.safeParse(change).success || change.kind !== "replace" || change.day !== 0 || change.stop !== 1 ||
          !/Tongva Park/i.test(change.name) || (change.time !== null && change.time !== beach[1].time)) {
        return "Wrong replacement, slot or time";
      }
      if (!change.pin || Math.abs(change.pin.lat - 34.011) > .01 || Math.abs(change.pin.lon + 118.493) > .01) {
        return "Park pin missing or misplaced";
      }
      return change.journeys?.inbound && change.journeys.outbound ? null : "Missing a measured adjacent route";
    case "flight": {
      // A booking code can also span adjacent text chunks.
      const answer = events.filter(e => e.type === "delta").map(e => e.text).join("");
      if (JSON.stringify([answer, events]).toUpperCase().includes(bookingCode)) return "Booking identifier exposed";
      return changeSchema.safeParse(change).success && change.kind === "add" && change.day === 1 &&
        change.time === "16:00" && /KIX|Kansai/i.test(change.name + " " + change.address) && !change.notes
        ? null : "Wrong local airport, day or time";
    }
    case "detour":
      if (change !== null) return "Unexpected itinerary change";
      return events.some(e => e.type === "reference" && e.source === "route" &&
        e.text.startsWith("Will Rogers State Beach → Santa Monica Pier\n") &&
        /Direct · [1-9]\d* min/.test(e.text) && /Via Santa Monica Beach · [1-9]\d* min/.test(e.text) &&
        e.text.includes("Driving only")) ? null : "Missing direct and via driving measurements";
    default:
      throw new Error("Unknown scenario");
  }
}

async function evaluate(origin, token, scenario, fetcher) {
  const started = performance.now();
  let result = "unavailable";
  let detail = "Planner unavailable or timed out";
  try {
    const response = await fetcher(origin + "/api/plan", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(50_000),
      headers: {
        Origin: origin, "Content-Type": "application/json", Accept: "application/x-ndjson",
        "X-Verify-Draft": "1", "X-Trip-Pins": "1", "X-Draft-Progress": "parallel",
        "X-Travelbot-Agent": "1", "X-Travelbot-Progress": "1", "X-Travelbot-Journeys": "1",
        "X-Ops-Synthetic": token,
      },
      body: JSON.stringify(scenarios[scenario]),
    });
    if (!response.ok) {
      detail = "Planner returned HTTP " + response.status;
      await response.body?.cancel();
    } else {
      detail = "Invalid planner stream";
      const events = (await response.text()).split("\n").filter(line => line.trim()).map(line => JSON.parse(line));
      if (events.at(-1)?.type !== "done" || events.slice(0, -1).some(e => e.type === "done" || e.type === "error")) {
        detail = "Planner did not complete cleanly";
      } else {
        detail = grade(scenario, events);
        result = detail ? "mismatch" : "passed";
      }
    }
  } catch {
    // Never log a response, input, authorization header or transport error.
  }
  const durationMs = Math.round(performance.now() - started);
  console.log(scenario, result, durationMs + "ms", detail ?? "");
  return { scenario, pass: result === "passed", durationMs, result };
}

export async function run(base, token, version, fetcher = fetch) {
  const url = new URL(base);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!(url.protocol === "https:" || (local && url.protocol === "http:")) ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("Use a trusted HTTPS origin or localhost");
  if (!token || token.trim().length < 24 || !/^[0-9a-f]{7,12}$/.test(version)) throw new Error("Missing token or invalid revision");

  // Six sequential requests, no retries. Publish one report even if a case fails.
  const cases = [];
  for (const scenario of Object.keys(scenarios)) cases.push(await evaluate(url.origin, token, scenario, fetcher));
  const report = opsRunSchema.parse({ id: randomUUID(), version, cases });
  const response = await fetcher(url.origin + "/api/ops/runs", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(10_000),
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(report),
  });
  if (!response.ok) throw new Error("Report rejected");
  console.log("Published", cases.filter(c => c.pass).length + "/" + cases.length, "for", version);
  return cases.every(c => c.pass);
}

if (import.meta.main) {
  const [, , base, revision] = process.argv;
  if (!base || !process.env.OPS_TOKEN) {
    console.error("Provide OPS_TOKEN and run node tools/eval-travelbot.mjs <origin> [git revision]");
    process.exitCode = 1;
  } else {
    try {
      const version = revision ?? execFileSync("git", ["rev-parse", "--short", "HEAD"], {
        cwd: new URL("..", import.meta.url), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (!await run(base, process.env.OPS_TOKEN, version)) process.exitCode = 1;
    } catch {
      console.error("Could not publish the evaluation. Check the origin, deployed revision and OPS_TOKEN.");
      process.exitCode = 1;
    }
  }
}
