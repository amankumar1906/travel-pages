"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import type { Trip } from "@itinerary/schema";
import { ApiError, loadTrip } from "@/lib/api";
import type { SaveState } from "@/lib/autosave";
import { EditorFrame, EditorLoading } from "./EditorFrame";
import { TripEditor } from "./TripEditor";
import { useAutosave } from "./useAutosave";
import styles from "./editor.module.css";

type LoadState =
  | { status: "loading" }
  | { status: "ready"; trip: Trip }
  | { status: "missing" }
  | { status: "failed"; message: string };

const STATUS_LABEL: Record<SaveState["status"], string> = {
  saved: "Saved",
  pending: "Saving…",
  saving: "Saving…",
  failed: "Not saved",
};

function SaveStatus({ state }: { state: SaveState }) {
  return (
    <span className={styles.status} data-state={state.status}>
      {STATUS_LABEL[state.status]}
    </span>
  );
}

function SaveFailure({
  state,
  onRetry,
}: {
  state: Extract<SaveState, { status: "failed" }>;
  onRetry: () => void;
}) {
  return (
    <div className={styles.failure} role="alert">
      <p className={styles.failureText}>
        <strong>Changes are not saved.</strong> {state.message}{" "}
        {state.retrying
          ? "Trying again…"
          : state.willRetry
            ? "Your edits are kept on this page and will be sent again shortly."
            : "Your edits are kept on this page."}
      </p>
      <button
        type="button"
        className="btn btn-quiet btn-small"
        disabled={state.retrying}
        onClick={onRetry}
      >
        Retry now
      </button>
    </div>
  );
}

function SavedEditor({ id, trip }: { id: string; trip: Trip }) {
  const { state, queue, retry } = useAutosave(id);
  return (
    <TripEditor
      initialTrip={trip}
      onChange={queue}
      status={<SaveStatus state={state} />}
      notice={
        state.status === "failed" ? <SaveFailure state={state} onRetry={retry} /> : null
      }
    />
  );
}

/** Loads the trip at `/i/[id]`, then hands it to the editor with autosave. */
export function TripPage({ id }: { id: string }) {
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const loaded = load.status === "ready";

  useEffect(() => {
    // Returning to a page that is already open keeps its unsaved state.
    if (loaded) return;
    const controller = new AbortController();
    loadTrip(id, controller.signal).then(
      (stored) => setLoad({ status: "ready", trip: stored.trip }),
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 404) {
          setLoad({ status: "missing" });
        } else {
          const message =
            error instanceof ApiError ? error.message : "Something went wrong.";
          setLoad({ status: "failed", message });
        }
      },
    );
    return () => controller.abort();
  }, [id, attempt, loaded]);

  if (load.status === "ready") return <SavedEditor id={id} trip={load.trip} />;
  if (load.status === "loading") return <EditorLoading />;

  if (load.status === "missing") {
    return (
      <EditorFrame>
        <h1 className={styles.messageTitle}>No itinerary at this link</h1>
        <p className={styles.messageText}>
          Check the link for a typo, or <Link href="/">create or open an itinerary</Link>.
        </p>
      </EditorFrame>
    );
  }

  return (
    <EditorFrame>
      <h1 className={styles.messageTitle}>Could not load this itinerary</h1>
      <p className={styles.messageText}>{load.message}</p>
      <p className={styles.messageActions}>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            setLoad({ status: "loading" });
            setAttempt((count) => count + 1);
          }}
        >
          Try again
        </button>
      </p>
    </EditorFrame>
  );
}
