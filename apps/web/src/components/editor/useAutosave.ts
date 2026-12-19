"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { StoredTrip, Thread, Trip } from "@itinerary/schema";
import { withoutProposals } from "@/lib/conversation";
import { mergeTrip, sameDays, sameTrip } from "@/lib/merge-trip";
import { ApiError, loadTrip, saveReview, saveTrip } from "@/lib/api";
import { Autosaver } from "@/lib/autosave";

export type SharedPlan = {
  initial?: Thread;
  subscribe: (listener: (snapshot: StoredTrip) => void) => () => void;
  ready: boolean;
  refresh: (signal: AbortSignal) => Promise<StoredTrip | null>;
  write: (thread: Thread, trip?: Trip) => Promise<void>;
};

/** Autosave and shared chat use the same revision. A stale browser must never
 * approve a proposal against cards it hasn't seen. */
type Conflict = { latest: StoredTrip; mine: Trip; theirs: Trip; labels: string[] };

export function useAutosave(stored: StoredTrip, revision: string, blocked: boolean, connection: string) {
  const [displayedVersion, setDisplayedVersion] = useState(stored.updatedAt);
  const [conflict, setConflict] = useState<Conflict>();
  const [syncError, setSyncError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [session] = useState(() => {
    const { id } = stored;
    let base = stored;
    let displayed = base.trip;
    let listener: ((snapshot: StoredTrip) => void) | undefined;
    let writing = false;
    let resolving = false;
    let refreshAfterWrite = false;
    let deferred: StoredTrip | undefined;
    const saver: Autosaver = new Autosaver(async (trip, options) => {
      // Both people may have started on the same version. Merge only after
      // a rejected write, and guard the merged write with the *new* version.
      if (resolving) throw new ApiError("Choose which edit to keep.", 409);
      let latest = base;
      for (let tries = 0; tries < 3; tries++) {
        const isRemote = latest !== base || displayed !== base.trip;
        const merged = isRemote ? mergeTrip(displayed, trip, latest.trip) : { trip, conflicts: [] };
        if (merged.conflicts.length) {
          const newest = saver.pendingTrip ?? trip;
          const mine = mergeTrip(displayed, newest, latest.trip);
          const theirs = mergeTrip(displayed, latest.trip, newest);
          resolving = true;
          setConflict({ latest, mine: mine.trip, theirs: theirs.trip, labels: mine.conflicts.length ? mine.conflicts : merged.conflicts });
          throw new ApiError("Choose which edit to keep.", 409);
        }
        try {
          const saved = await saveTrip(id, merged.trip, { ...options, version: latest.updatedAt });
          base = saved;
          displayed = isRemote ? trip : saved.trip;
          if (isRemote) deferred = saved;
          else setDisplayedVersion(saved.updatedAt);
          return;
        } catch (error) {
          if (!(error instanceof ApiError) || error.status !== 409) throw error;
          latest = await loadTrip(id);
        }
      }
      throw new Error("The trip is busy. Your changes are waiting to save.");
    });
    return {
      saver,
      canRetry: () => !resolving,
      subscribe(next: (snapshot: StoredTrip) => void) {
        listener = next;
        return () => { listener = undefined; };
      },
      resolve(c: Conflict, mine: boolean) {
        resolving = false;
        saver.discardPending();
        setConflict(undefined);
        base = c.latest;
        displayed = base.trip;
        deferred = undefined;
        const selected = mine ? c.mine : c.theirs;
        // Mirror the API's proposal invalidation for the chosen days. The
        // previous thread may describe a different card at this position.
        const thread = base.thread && !sameDays(base.trip.days, selected.days)
          ? withoutProposals(base.thread) : base.thread;
        listener?.({ ...base, trip: selected, thread });
        setDisplayedVersion(base.updatedAt);
        if (!sameTrip(selected, base.trip)) {
          saver.queue(selected);
          void saver.flush();
        }
      },
      async refresh(signal: AbortSignal, target?: string) {
        if (writing) refreshAfterWrite = true;
        if (saver.hasUnsaved || writing || signal.aborted) return null;
        const start = base;
        if (target === undefined || target > base.updatedAt) {
          const latest = await loadTrip(id, signal);
          if (writing) refreshAfterWrite = true;
          if (signal.aborted || start !== base || saver.hasUnsaved || writing) return null;
          if (latest.updatedAt > base.updatedAt) deferred = latest;
        }
        if (!deferred) return null;
        base = deferred;
        setDisplayedVersion(base.updatedAt);
        displayed = base.trip;
        deferred = undefined;
        // Apply a live snapshot in the same turn that advances its revision.
        if (target === undefined) return base;
        listener?.(base);
        return null;
      },
      async write(thread: Thread, trip?: Trip) {
        if (saver.hasUnsaved || writing) throw new Error("Wait for the itinerary to save, then try again.");
        writing = true;
        try {
          base = await saveReview(id, base.updatedAt, thread, trip);
          setDisplayedVersion(base.updatedAt);
          displayed = base.trip;
        } finally {
          writing = false;
          if (refreshAfterWrite) {
            refreshAfterWrite = false;
            setAttempt(n => n + 1);
          }
        }
      },
    };
  });
  const { saver } = session;
  const state = useSyncExternalStore(saver.subscribe, saver.getState, saver.getState);

  // The socket carries revisions only. Opening a form or dragging a stop
  // defers snapshots so another visitor cannot erase an unfinished draft.
  useEffect(() => {
    if (blocked || state.status !== "saved") return;
    const request = new AbortController();
    session.refresh(request.signal, revision).then(() => {
      if (!request.signal.aborted) setSyncError(false);
    }).catch(() => { if (!request.signal.aborted) setSyncError(true); });
    return () => request.abort();
  }, [session, blocked, state, revision, connection, attempt]);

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
    const online = () => {
      if (saver.getState().status === "failed" && session.canRetry()) void saver.flush();
    };
    window.addEventListener("online", online);
    window.addEventListener("pagehide", flushNow);
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", online);
      window.removeEventListener("pagehide", flushNow);
      window.removeEventListener("beforeunload", onBeforeUnload);
      // Runs when the editor is hidden by in-app navigation too.
      flushNow();
    };
  }, [saver, session]);

  return {
    state, displayedVersion, queue: saver.queue, retry: () => void saver.flush(),
    conflict, resolve: (mine: boolean) => conflict && session.resolve(conflict, mine),
    syncError, retrySync: () => setAttempt(n => n + 1),
    shared: { subscribe: session.subscribe, initial: stored.thread, ready: state.status === "saved", refresh: session.refresh, write: session.write },
  };
}
