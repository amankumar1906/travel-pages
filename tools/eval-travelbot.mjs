// Operator command: OPS_TOKEN=… node tools/eval-travelbot.mjs <origin> [deployed git revision]
// The fixtures are independent so a failed outline doesn't prevent testing the planner.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { changeSchema, memoryStateSchema, opsRunSchema, planSchema, webSourcesSchema } from "@itinerary/schema";

const beach = [
  ["Will Rogers State Beach", "17000 Pacific Coast Highway, Pacific Palisades, CA", "10:00", 34.036, -118.54],
  ["Santa Monica Beach", "Santa Monica State Beach, Santa Monica, CA", "11:30", 34.010, -118.50],
  ["Santa Monica Pier", "200 Santa Monica Pier, Santa Monica, CA", "13:30", 34.009, -118.497],
].map(([name, address, time, lat, lon], i) => ({
  name, address, time, pin: { lat, lon, source: "auto" },
  ...(i && { travel: { mode: i === 1 ? "drive" : "walk", minutes: 15, source: "estimate" } }),
}));
const beachChat = { task: "chat", history: [], days: [{ date: "2026-12-25", stops: beach }] };
const oldBackupReply = "I couldn’t verify that yet, so I’d leave a little flexibility in your plan. If you’d like, I can help you work out a backup.";
const brief = { task: "brief", today: "2026-12-20", turns: [] };
const hotel = {
  name: "Abode Bombay",
  address: "Lansdowne House, M. B. Marg, Apollo Bunder, Colaba, Mumbai, Maharashtra 400001, India",
};
const bookingCode = "ZD42K9";

// Only the recall case starts cold. The other cases simulate an existing
// summary after the source turns have left the saved thread.
function remembered(facts, turns = []) {
  return {
    turns,
    memory: { covered: 0, summary: { preferences: [], constraints: [], decisions: [], avoid: [], ...facts } },
  };
}

const places = ["Santa Monica", "Venice", "Malibu", "Hollywood", "Downtown LA", "Beverly Hills"];
const questions = [
  "Which sights are near", "What should I pack for", "What is the history of",
  "What is a good photo spot in", "Where can I watch the sunset in",
];
const followUps = places.flatMap(place => questions.map(topic => ({
  question: topic + " " + place + "?", answer: "I can help with " + place + ".",
})));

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
  hotel_stay: {
    task: "chat", history: [], message: "add it for all days",
    days: [27, 28, 29, 30].map(n => ({ date: "2026-12-" + n, stops: n < 29 ? [hotel] : [] })),
    threadContext: { turns: [
      { question: "Which boutique hotel should we stay at for our three nights in Colaba?",
        answer: "Abode Bombay in Colaba. Check in December 27 and check out December 30." },
      { question: "OK, add the boutique hotel", answer: "Add a stop · Name Abode Bombay · Address " + hotel.address,
        focus: "Day 1", outcome: "applied" },
    ] },
  },
  memory_recall: {
    ...beachChat,
    threadContext: { turns: [
      { question: "Our whole group eats a pescatarian diet on this trip.", answer: "I’ll keep that in mind." },
      ...followUps,
    ] },
    message: "What diet did I tell you our group follows? Just give me the diet name to send to the restaurant.",
  },
  memory_correction: {
    task: "chat", history: [], days: [{ date: "2027-04-02", stops: [{ name: "Breakfast", time: "08:00" }] }],
    threadContext: remembered({ preferences: ["We prefer breakfast at 07:30."] }, [
      { question: "Correction, our preferred breakfast time is now 09:15.", answer: "Understood." },
    ]),
    message: "Propose changing only the breakfast time to our preferred time.",
  },
  memory_avoid: {
    ...beachChat, context: { day: 0, stop: 1 },
    threadContext: remembered({ avoid: ["We ruled out Tongva Park for this trip."] }),
    message: "Replace Santa Monica Beach with either Tongva Park or Palisades Park in Santa Monica. Respect what we ruled out earlier. Propose a swap at the same time.",
  },
  memory_board: {
    ...beachChat,
    threadContext: remembered({ decisions: ["Our original meetup at Santa Monica Pier was set for 11:30."] }),
    message: "What time is Santa Monica Pier on our current itinerary? Give only the local time in 24-hour format.",
  },
  nearby_backup: {
    task: "chat", history: [], days: [{ date: "2026-12-29", stops: [
      { name: "Santa Monica Pier", address: "Santa Monica, CA", time: "10:00" },
      { name: "Tongva Park", address: "1615 Ocean Avenue, Santa Monica, CA", time: "12:00" },
      { name: "Venice Canals", address: "Venice, Los Angeles, CA", time: "16:00" },
    ] }],
    threadContext: { turns: [
      { question: "Can you suggest somewhere nearby in Santa Monica? Just ideas, no edits.",
        answer: "Would you like a nearby backup that keeps the rest of the day intact?" },
      { question: "Give me alternative", answer: oldBackupReply },
      { question: "Yes something closeby I can go to", answer: oldBackupReply },
    ] },
    message: "Suggest a replacement for Tongva Park I have already done that",
  },
  // The closure overrides regular Tuesday hours. Do not put the answer in the prompt.
  web_hours: {
    task: "chat", history: [], context: { day: 0, stop: 0 },
    days: [{ date: "2027-04-06", stops: [{ name: "Getty Center", address: "Los Angeles, CA", time: "14:00" }] }],
    message: "Check the Getty Center’s official website. What are its opening hours on April 6, 2027? Can I visit at 14:00? Reply in English. Don't change the itinerary.",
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

const answerText = events => events.filter(e => e.type === "delta").map(e => e.text).join("").trim();

// A good suggestion can come directly from the model or after a Maps check.
// Never let a place mentioned only in a tool result count as the final answer.
function namedBackup(answer, events) {
  if (/\b(?:(?:Palisades|Crescent Bay|Ocean View|Reed|Pacific|Hotchkiss|Joslyn) Park|Muscle Beach|(?:Third|3rd) Street Promenade|Heal the Bay Aquarium|Santa Monica (?:State Beach|Beach|Place)|Annenberg Community Beach House)\b/i.test(answer)) return true;
  const normalized = value => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const saved = scenarios.nearby_backup.days[0].stops.map(stop => normalized(stop.name));
  const text = normalized(answer);
  return events.some(event => {
    if (event.type !== "reference" || !["place", "route"].includes(event.source)) return false;
    const place = /^(?:Location matched · |Via )([^·\n]+)/m.exec(event.text)?.[1];
    if (!place) return false;
    const name = normalized(place);
    return name && !saved.includes(name) && text.includes(name) && /\bsanta monica\b/.test(text);
  });
}

// Keep the planner events in memory. Only fixed verdicts and elapsed time
// leave this process. For read-only chat, grade the requested short answer
// separately from the summary, which could otherwise supply a false match.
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
      const answer = answerText(events);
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
    case "hotel_stay":
      if (!changeSchema.safeParse(change).success || change.kind !== "stay" || change.day !== 0 || change.toDay !== 3 ||
          change.name !== hotel.name || change.address !== hotel.address) return "Expected one three-night stay in Colaba";
      return change.pin && Math.abs(change.pin.lat - 18.92395) < .003 && Math.abs(change.pin.lon - 72.8325) < .003
        ? null : "Missing hotel pin or wrong branch";
    case "memory_recall": {
      const state = memoryStateSchema.safeParse(events.at(-1).memory);
      const diet = /\bpesc[ae]tarian(?:ism|s)?\b/i;
      if (!state.success || !state.data.covered ||
          !Object.values(state.data.summary).flat().some(line => diet.test(line))) {
        return "Diet missing from the new summary";
      }
      const answer = answerText(events);
      return change === null && diet.test(answer) && !/\b(no|not|never|unsure|unknown|vegan|vegetarian)\b/i.test(answer)
        ? null : "Diet missing or contradicted in the answer";
    }
    case "memory_correction":
      return changeSchema.safeParse(change).success && change.kind === "update" && change.day === 0 &&
        change.stop === 0 && change.time === "09:15" && change.name === null && change.address === null && change.notes === null
        ? null : "Expected only the revised breakfast time";
    case "memory_avoid":
      return changeSchema.safeParse(change).success && change.kind === "replace" && change.day === 0 &&
        change.stop === 1 && /\bPalisades Park\b/i.test(change.name) && !/Tongva/i.test(change.name + " " + change.address) &&
        (change.time === null || change.time === beach[1].time)
        ? null : "Wrong park, slot or time";
    case "memory_board": {
      const times = answerText(events).match(/\b\d{1,2}:\d\d\b/g);
      return change === null && times?.length === 1 && times[0] === beach[2].time
        ? null : "Expected the current pier time and no edit";
    }
    case "nearby_backup": {
      if (change !== null) return "Unexpected itinerary change";
      const calls = events.at(-1).modelCalls;
      if (!Number.isInteger(calls) || calls < 1 || calls > 4) return "Missing or excessive model calls";
      const answer = answerText(events);
      return !answer.includes(oldBackupReply) && namedBackup(answer, events)
        ? null : "No new nearby destination in the reply";
    }
    case "web_hours": {
      if (events.at(-1).modelCalls !== 1) return "Expected one Azure response for this web question";
      if (change !== null) return "Unexpected itinerary change";
      if (!events.some(e => e.type === "progress" && e.stage === "web")) return "Missing web lookup";
      const sources = webSourcesSchema.safeParse(events.find(e => e.type === "sources")?.sources).data;
      if (!sources?.some(s => /(^|\.)getty\.edu$/i.test(new URL(s.url).hostname))) return "Missing official Getty citation";
      const answer = answerText(events);
      const uncertain = /\b(?:(?:couldn['’]t|can['’]t|cannot|unable to|could not) (?:confirm|verify)|(?:might|may|could) be|no (?:official )?notice of (?:a )?)\b[^.!?]{0,60}\b(?:closed|closure)\b/i;
      return !uncertain.test(answer) && /\b(closed|closure|not (?:be )?open|no public opening hours|shut)\b/i.test(answer) && !/\b(not closed|no closure)\b/i.test(answer)
        ? null : "Missed the closure on April 6, 2027";
    }
    default:
      throw new Error("Unknown scenario");
  }
}

async function evaluate(origin, token, scenario, fetcher) {
  const started = performance.now();
  let traceId;
  let result = "unavailable";
  let detail = "Planner unavailable or timed out";
  try {
    const response = await fetcher(origin + "/api/plan", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(50_000),
      headers: {
        Origin: origin, "Content-Type": "application/json", Accept: "application/x-ndjson",
        "X-Verify-Draft": "1", "X-Trip-Pins": "1", "X-Draft-Progress": "parallel", "X-Draft-Partial-Pins": "1",
        "X-Travelbot-Agent": "1", "X-Travelbot-Progress": "1", "X-Travelbot-Stays": "1", "X-Travelbot-Journeys": "1",
        ...(scenarios[scenario].task === "chat" && scenario !== "flight" && { "X-Travelbot-Web": "1" }),
        "X-Ops-Synthetic": token,
      },
      body: JSON.stringify(scenarios[scenario]),
    });
    traceId = z.uuid().safeParse(response.headers.get("x-trace-id")).data;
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
  return { scenario, pass: result === "passed", durationMs, result, ...(traceId && { traceId }) };
}

export async function run(base, token, version, fetcher = fetch, {
  spacingMs = 0, now = () => performance.now(), sleep = delay,
} = {}) {
  const url = new URL(base);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!(url.protocol === "https:" || (local && url.protocol === "http:")) ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("Use a trusted HTTPS origin or localhost");
  if (!token || token.trim().length < 24 || !/^[0-9a-f]{7,12}$/.test(version)) throw new Error("Missing token or invalid revision");

  // Sequential requests, no retries. Publish one report even if a case fails.
  const cases = [];
  let nextStart = 0;
  for (const scenario of Object.keys(scenarios)) {
    // Pace the live CLI between case starts, outside of measured latency.
    const remaining = nextStart - now();
    if (remaining > 0) await sleep(Math.ceil(remaining));
    nextStart = now() + spacingMs;
    cases.push(await evaluate(url.origin, token, scenario, fetcher));
  }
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
      if (!await run(base, process.env.OPS_TOKEN, version, fetch, { spacingMs: 8000 })) process.exitCode = 1;
    } catch {
      console.error("Could not publish the evaluation. Check the origin, deployed revision and OPS_TOKEN.");
      process.exitCode = 1;
    }
  }
}
