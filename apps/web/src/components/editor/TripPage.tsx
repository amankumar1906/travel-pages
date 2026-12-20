"use client";

import Link from "next/link";
import { Link2, Check } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { StoredTrip } from "@itinerary/schema";
import { ApiError, loadTrip } from "@/lib/api";
import type { SaveState } from "@/lib/autosave";
import { EditorFrame, EditorLoading } from "./EditorFrame";
import { useLiveRoom, useRoomSnapshot } from "./useLiveRoom";
import { People } from "./People";
import { DraftBoard } from "./DraftBoard";
import { TripEditor } from "./TripEditor";
import { useAutosave } from "./useAutosave";
import styles from "./editor.module.css";

type LoadState =
  | { status: "loading" }
  | { status: "ready"; stored: StoredTrip }
  | { status: "missing" }
  | { status: "deleted" }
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
      <span role="status" className={state.status === "saved" ? "visually-hidden" : styles.status} data-state={state.status}>
        {STATUS_LABEL[state.status]}
      </span>
      <button className={"btn btn-primary " + styles.copyLink} aria-label={result === "copied" ? "Copied" : "Copy link"}
        title="Anyone with this link can edit or delete the trip and read both chats" onClick={copy}>
        {result === "copied" ? <Check size={17} /> : <Link2 size={17} />}
        <span aria-live="polite">{result === "copied" ? "Copied" : "Copy link"}</span>
      </button>
      {result && (
        <span role="status" className={styles.tip}>
          {result === "failed" ? "Copy the address from your browser." : "Anyone with the link can edit or delete this trip and read both chats."}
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

function Participants({ room, revision }: { room: ReturnType<typeof useLiveRoom>["room"]; revision?: string }) {
  const snapshot = useRoomSnapshot(room);
  // Pointer coordinates refer to positions in a particular saved board.
  // Keep people visible while hiding markers from an out-of-date layout.
  const peers = snapshot.peers.map(peer => revision && peer.revision === revision
    ? peer : { ...peer, cursor: null, editing: null });
  return <People room={{ ...snapshot, peers }} />;
}

function SavedEditor({ stored, onMissing }: { stored: StoredTrip; onMissing: () => void }) {
  const { room, version, remoteTitle, blocked, connection } = useLiveRoom(stored.id, onMissing);
  const { state, displayedVersion, queue, retry, shared, conflict, resolve, syncError, retrySync } =
    useAutosave(stored, version, blocked, connection);
  useEffect(() => room.setRevision(displayedVersion), [room, displayedVersion]);
  return (
    <TripEditor
      initialTrip={stored.trip}
      savedTrip={{
        id: stored.id, version: displayedVersion, onMissing,
        disabled: state.status !== "saved" || syncError || version > displayedVersion,
      }}
      shared={shared}
      remoteTitle={blocked || state.status !== "saved" ? undefined : remoteTitle}
      busy={!!conflict}
      onChange={queue}
      status={<SaveStatus state={state} />}
      tripChat={<Participants room={room} revision={state.status === "saved" ? displayedVersion : undefined} />}
      notice={
        conflict ? <div className={styles.conflict} role="alert">
          <div><strong>Conflicting edits</strong><p>{conflict.labels.join(", ")} changed while you were editing. Choose which version to keep.</p></div>
          <div>
            <button type="button" className="btn btn-quiet btn-small" onClick={() => resolve(false)}>Use latest</button>
            <button type="button" className="btn btn-primary btn-small" onClick={() => resolve(true)}>Save mine</button>
          </div>
        </div> : state.status === "failed" ? <SaveFailure state={state} onRetry={retry} /> :
        syncError ? <div role="alert" className={styles.failure}>Couldn’t load changes from your group.
          <button className="btn btn-small btn-quiet" onClick={retrySync}>Retry</button></div> : null
      }
    />
  );
}

/** Loads the trip at `/i/[id]`, then hands it to the editor with autosave. */
export function TripPage({ id }: { id: string }) {
  const [load, setLoad] = useState<LoadState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const onMissing = useCallback(() => setLoad({ status: "deleted" }), []);

  useEffect(() => {
    // Returning to a page that is already open keeps its unsaved state.
    if (load.status !== "loading") return;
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
  }, [id, attempt, load.status]);

  if (load.status === "ready" && load.stored.thread?.planning) {
    return <DraftBoard key={id} stored={load.stored} onMissing={onMissing} finish={stored => setLoad({ status: "ready", stored })} />;
  }
  if (load.status === "ready") return <SavedEditor key={id} stored={load.stored} onMissing={onMissing} />;
  if (load.status === "loading") return <EditorLoading />;

  if (load.status === "missing" || load.status === "deleted") {
    const deleted = load.status === "deleted";
    return (
      <EditorFrame>
        <h1 className={styles.messageTitle}>{deleted ? "Itinerary deleted" : "No itinerary at this link"}</h1>
        <p className={styles.messageText}>
          {deleted ? "This trip and its chats were removed for everyone. You can " : "Check the link for a typo, or "}
          <Link href="/">create or open an itinerary</Link>.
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
