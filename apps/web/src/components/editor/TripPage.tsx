"use client";

import Link from "next/link";
import { Link2, Check } from "lucide-react";
import { useEffect, useState } from "react";
import type { StoredTrip } from "@itinerary/schema";
import { ApiError, loadTrip } from "@/lib/api";
import type { SaveState } from "@/lib/autosave";
import { EditorFrame, EditorLoading } from "./EditorFrame";
import { TripEditor } from "./TripEditor";
import { useAutosave } from "./useAutosave";
import styles from "./editor.module.css";

type LoadState =
  | { status: "loading" }
  | { status: "ready"; stored: StoredTrip }
  | { status: "missing" }
  | { status: "failed"; message: string };

const STATUS_LABEL: Record<SaveState["status"], string> = {
  saved: "Saved",
  pending: "Saving…",
  saving: "Saving…",
  failed: "Not saved",
};

function SaveStatus({ state }: { state: SaveState }) {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!result) return;
    const timeout = setTimeout(() => setResult(null), 3000);
    return () => clearTimeout(timeout);
  }, [result]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(location.origin + location.pathname);
      setResult("copied");
    } catch {
      setResult("failed");
    }
  }

  return (
    <div className={styles.actions}>
      <span role="status" className={styles.status} data-state={state.status}>
        {STATUS_LABEL[state.status]}
      </span>
      <button className="btn btn-primary" title="Anyone with this link can edit the trip" onClick={copy}>
        {result === "copied" ? <Check size={17} /> : <Link2 size={17} />}
        <span aria-live="polite">{result === "copied" ? "Copied" : "Copy link"}</span>
      </button>
      {result && (
        <span role="status" className={styles.tip}>
          {result === "failed" ? "Copy the address from your browser." : "Anyone with the link can edit this trip and see its chat."}
        </span>
      )}
    </div>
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

function SavedEditor({ stored }: { stored: StoredTrip }) {
  const { state, queue, retry, shared } = useAutosave(stored);
  return (
    <TripEditor
      initialTrip={stored.trip}
      shared={shared}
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
      (stored) => setLoad({ status: "ready", stored }),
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

  if (load.status === "ready") return <SavedEditor key={id} stored={load.stored} />;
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
