import { countDays, webSourcesSchema, type OpsEvent } from "@itinerary/schema";
import { DRAFT_BATCH_SIZE, type BriefResult, type DraftEvent, type DraftInput } from "@itinerary/shared/draft";
import type { ChatEvent, ChatInput } from "@itinerary/shared/chat";
import type { PlayTrip } from "@itinerary/shared/play-trip";
import { insertIndex } from "@itinerary/shared/editor";
import { planStay } from "@itinerary/shared/stay";

type Check = OpsEvent["evaluations"][number]["check"];

// One result per applicable rule per request. In a batch all days must pass.
function grade(event: OpsEvent, check: Check, pass: boolean) {
  const previous = event.evaluations.find(g => g.check === check);
  if (previous) previous.pass &&= pass;
  else event.evaluations.push({ check, pass });
}

// Inputs and outputs come from the typed server handlers, while they are in
// memory. Copy only counts and verdicts. Never persist a response or prompt.
export function observeOutput(event: OpsEvent, input: unknown, output: unknown) {
  if (!output || typeof output !== "object") return;
  switch (event.task) {
    case "brief": {
      const { plan } = ("result" in output ? output.result : output) as BriefResult;
      if (!plan) return; // A clarifying question has no outline to grade.
      event.days = plan.headings.length;
      grade(event, "dates", countDays(plan.start, plan.end) === event.days);
      const unique = new Set(plan.headings.map(h => h.trim().toLowerCase()));
      grade(event, "outline", unique.size === event.days && !unique.has(""));
      return;
    }
    case "draft": {
      const item = output as DraftEvent;
      if (item.type === "progress" && item.stage === "repairing") event.repairs++;
      if (item.type !== "day") return;
      const { activities, checks } = item;
      const legs = activities.slice(1);
      event.days++;
      event.stops += activities.length;
      event.pins += activities.filter(s => !!s.pin).length;
      event.legs += legs.length;
      event.routed += legs.filter(s => s.travel?.source === "route").length;
      event.conflicts += checks?.conflicts ?? 0;
      event.adjusted += checks?.adjusted ?? 0;
      event.savedMinutes += checks?.savedMinutes ?? 0;
      if (!item.freeDay) grade(event, "coverage", activities.length > 0 && activities.every(s => !!s.pin));
      grade(event, "order", legs.every((s, i) => s.time > activities[i].time) && !checks?.conflicts);
      if (legs.length) grade(event, "connections", legs.every(s => !!s.travel?.minutes));
      return;
    }
    case "booking":
    case "chat": {
      const item = output as ChatEvent;
      if (item.type === "sources") {
        const sources = webSourcesSchema.safeParse(item.sources);
        // Only one source list may accompany a reply. Keep counts, never the links.
        event.webSources = sources.success && event.webSources === undefined ? sources.data.length : 0;
        return;
      }
      if (item.type !== "done" || !item.change) return;
      event.proposal = true;
      const { kind, day, stop, toDay, to, journeys, pin, time, notes } = item.change;
      const days = (input as ChatInput).days;
      if (kind === "stay" && event.task === "chat") {
        const plan = planStay(days, item.change);
        grade(event, "target", !!plan && !!(plan.add.length || plan.convert.length));
        grade(event, "grounding", !!pin);
        return;
      }
      const list = days[day]?.stops;
      const destination = toDay !== null && days[toDay]?.stops;
      const validMove = kind !== "move" || (destination && to !== null &&
        to <= destination.length - Number(day === toDay) && (day !== toDay || stop !== to));
      grade(event, "target", !!list && (kind === "add" || !!list[stop]) && !!validMove);
      if (event.task === "booking") {
        grade(event, "booking", (kind === "add" || kind === "update") && notes === null);
      } else if (list && (kind === "replace" || kind === "add")) {
        grade(event, "grounding", !!pin);
        const i = kind === "add" ? insertIndex(list, time ?? "") : stop;
        const next = list[i + Number(kind === "replace")];
        const road = (mode?: string) => !mode || mode === "drive" || mode === "walk";
        const before = i > 0 && road(list[i]?.travel?.mode);
        const after = next && road(next.travel?.mode);
        event.legs = Number(before) + Number(!!after);
        event.routed = Number(!!journeys?.inbound) + Number(!!journeys?.outbound);
        if (event.legs) grade(event, "connections",
          (!before || !!journeys?.inbound?.minutes) && (!after || !!journeys?.outbound?.minutes));
      }
      return;
    }
    case "play": {
      const { days } = output as PlayTrip;
      if (!days) return;
      for (const { stops } of days) {
        event.days++;
        event.stops += stops.length;
        event.pins += stops.filter(s => !!s.point).length;
        event.legs += Math.max(0, stops.length - 1);
        event.routed += stops.slice(1).filter(s => !!s.path).length;
      }
      return;
    }
  }
}

export function finishChecks(event: OpsEvent, input: unknown) {
  if (["invalid", "limited", "cancelled"].includes(event.outcome)) return;
  if (event.task === "chat" || event.task === "booking") {
    const booking = event.task === "booking";
    const memory = event.spans.find(s => s.kind === "memory");
    if (memory) grade(event, "memory", memory.ok);
    const web = event.spans.filter(s => s.kind === "web");
    // A search may request a Maps lookup before offering any claim to cite.
    if (event.webOutcome === "continued" && event.webSources === undefined) {
      event.webSources = 0;
    } else if (web.length || event.webSources !== undefined) {
      event.webSources ??= 0;
      const cited = event.webOutcome === undefined || event.webOutcome === "cited";
      grade(event, "sources", !booking && web.length === 1 && web[0].ok && cited && event.webSources > 0);
    }
    // A native web lookup runs inside one of the four chat rounds. Only
    // memory compaction can add a model call outside the agent loop.
    const calls = booking ? 1 : 4 + Number(!!memory);
    const lookups = booking ? 0 : 3 + Number(!!web.length);
    grade(event, "budget", event.modelCalls <= calls && event.tools <= lookups &&
      web.length <= (booking ? 0 : 1));
  }
  if (event.task === "draft") {
    const draft = input as DraftInput;
    const expected = Math.min(DRAFT_BATCH_SIZE, draft.plan.headings.length - draft.from);
    grade(event, "completion", event.outcome === "ok" && event.days === expected);
  }
}
