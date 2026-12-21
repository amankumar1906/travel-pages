import { useEffect, useState } from "react";
import { travelSchema, type Travel } from "@itinerary/schema";
import type { Doc, Stop } from "@itinerary/shared/editor";
import { km, pinPoint, roadMode } from "@itinerary/shared/play-trip";
import { estimateTravel } from "@/lib/planner";

// A previously approved Travelbot edit may have removed both adjacent times.
// Preview at most one replacement's worth on open. A later drag, clear or
// change of location must never apply an old suggestion to new endpoints.
function pairKey(from: Stop, to: Stop) {
  return JSON.stringify([from.key, from.pin, to.key, to.pin]);
}

function missingRoutes(doc: Doc) {
  const pairs = [];
  for (const { stops } of doc.days) {
    for (let i = 1; i < stops.length; i++) {
      const from = stops[i - 1];
      const to = stops[i];
      if (to.travel || from.pin?.source !== "auto" || to.pin?.source !== "auto") continue;
      const mode = roadMode(km(pinPoint(from.pin), pinPoint(to.pin)));
      if (!mode) continue;
      pairs.push({ from, to, mode });
      if (pairs.length === 2) return pairs;
    }
  }
  return pairs;
}

export function useMissingRoutes(doc: Doc, hasApprovedEdit: boolean) {
  const [pairs] = useState(() => hasApprovedEdit ? missingRoutes(doc) : []);
  const [previews, setPreviews] = useState<Record<string, Travel>>({});
  useEffect(() => {
    if (!pairs.length) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
    // Wait until the board is painted before spending any routing requests.
    const frame = requestAnimationFrame(() => pairs.forEach(({ from, to, mode }) => {
      estimateTravel(from, to, mode, signal).then(data => {
        const route = travelSchema.safeParse(data);
        if (!signal.aborted && route.success && route.data.source === "route" &&
            route.data.mode === mode && route.data.minutes) {
          setPreviews(prev => ({ ...prev, [pairKey(from, to)]: route.data }));
        }
      }).catch(() => { /* Leave Add travel available when Maps is offline. */ });
    }));
    return () => {
      cancelAnimationFrame(frame);
      controller.abort();
    };
  }, [pairs]);

  return (from: Stop, to: Stop) => !to.travel && pairs.length ? previews[pairKey(from, to)] : undefined;
}
