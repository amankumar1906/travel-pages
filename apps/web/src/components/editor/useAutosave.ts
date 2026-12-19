"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { Trip } from "@itinerary/schema";
import { saveTrip } from "@/lib/api";
import { Autosaver, type SaveState } from "@/lib/autosave";

/** Autosave for one trip: hand `queue` each new version and render `state`. */
export function useAutosave(id: string): {
  state: SaveState;
  queue: (trip: Trip) => void;
  retry: () => void;
} {
  const [saver] = useState(
    () => new Autosaver((trip, options) => saveTrip(id, trip, options)),
  );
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

  return { state, queue: saver.queue, retry: () => void saver.flush() };
}
