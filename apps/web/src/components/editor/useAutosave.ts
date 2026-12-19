"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { StoredTrip, Thread, Trip } from "@itinerary/schema";
import { loadTrip, saveReview, saveTrip } from "@/lib/api";
import { Autosaver } from "@/lib/autosave";

export type SharedPlan = {
  initial?: Thread;
  ready: boolean;
  refresh: (signal: AbortSignal) => Promise<StoredTrip | null>;
  write: (thread: Thread, trip?: Trip) => Promise<void>;
};

/** Autosave and shared chat use the same revision. A stale browser must never
 * approve a proposal against cards it hasn't seen. */
export function useAutosave(stored: StoredTrip) {
  const [session] = useState(() => {
    const { id } = stored;
    let version = stored.updatedAt;
    const saver = new Autosaver(async (trip, options) => {
      const saved = await saveTrip(id, trip, { ...options, version });
      version = saved.updatedAt;
    });
    return {
      saver,
      async refresh(signal: AbortSignal) {
        const start = version;
        if (saver.hasUnsaved) return null;
        const latest = await loadTrip(id, signal);
        if (signal.aborted || start !== version || saver.hasUnsaved || latest.updatedAt === version) return null;
        version = latest.updatedAt;
        return latest;
      },
      async write(thread: Thread, trip?: Trip) {
        if (saver.hasUnsaved) throw new Error("Wait for the itinerary to save, then try again.");
        const saved = await saveReview(id, version, thread, trip);
        version = saved.updatedAt;
      },
    };
  });
  const { saver } = session;
  const state = useSyncExternalStore(saver.subscribe, saver.getState, saver.getState);

  useEffect(() => {
    // Send pending edits as the tab is hidden or closed.
    const flushNow = () => void saver.flush({ keepalive: true });
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flushNow();
    };
    // Ask before leaving only when something still has not reached the server.
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (saver.hasUnsaved) event.preventDefault();
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flushNow);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flushNow);
      window.removeEventListener("beforeunload", onBeforeUnload);
      // Runs when the editor is hidden by in-app navigation too.
      flushNow();
    };
  }, [saver]);

  return {
    state, queue: saver.queue, retry: () => void saver.flush(),
    shared: { initial: stored.thread, ready: state.status === "saved", refresh: session.refresh, write: session.write },
  };
}
