import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Ellipsis, Image as ImageIcon, Trash2 } from "lucide-react";
import { ApiError, deleteTrip } from "@/lib/api";
import editor from "./editor.module.css";
import styles from "./trip-menu.module.css";

export type SavedTripControls = {
  id: string;
  version: string;
  disabled: boolean;
  onMissing: () => void;
};

type Props = SavedTripControls & { title: string; onChangeCover?: () => void };

export function TripMenu({ onChangeCover, ...trip }: Props) {
  const [anchor, setAnchor] = useState<DOMRect>();
  const [confirming, setConfirming] = useState(false);
  const menu = useRef<HTMLDialogElement>(null);

  function dismiss() {
    menu.current?.close();
    setAnchor(undefined);
  }

  useLayoutEffect(() => {
    if (!anchor) return;
    const el = menu.current!;
    el.showModal();
    return () => el.close();
  }, [anchor]);

  return <>
    <button type="button" className={editor.change} aria-haspopup="dialog" aria-expanded={!!anchor}
      aria-label="Trip options" title="Trip options" onClick={event => {
        event.currentTarget.focus({ preventScroll: true });
        setAnchor(event.currentTarget.getBoundingClientRect());
      }}>
      <Ellipsis size={21} />
    </button>
    {anchor && createPortal(
      <dialog ref={menu} className={styles.options} aria-label="Trip options"
        style={{ top: anchor.bottom + 6, right: window.innerWidth - anchor.right }}
        onCancel={dismiss}
        onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
        {onChangeCover && <button type="button" aria-haspopup="dialog" onClick={() => {
          dismiss();
          onChangeCover();
        }}>
          <ImageIcon size={17} /> Change cover
        </button>}
        <button type="button" aria-haspopup="dialog" className={styles.destructive} disabled={trip.disabled}
          onClick={() => { dismiss(); setConfirming(true); }}>
          <Trash2 size={17} /> Delete itinerary
        </button>
        {trip.disabled && <p className="hint">Wait for changes to finish saving.</p>}
      </dialog>, document.body,
    )}
    {confirming && <DeleteConfirmation {...trip} close={() => setConfirming(false)} />}
  </>;
}

function DeleteConfirmation({ id, version, title, disabled, onMissing, close }: Props & { close: () => void }) {
  // Never silently extend confirmation to changes made while the dialog was open.
  const [snapshot] = useState({ version, title });
  const [status, setStatus] = useState<"ready" | "deleting" | "stale" | "failed">("ready");
  const deleting = status === "deleting";
  const stale = status === "stale" || version !== snapshot.version;
  const dialog = useRef<HTMLDialogElement>(null);
  const uid = useId();

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  async function remove() {
    if (deleting || stale || disabled) return;
    setStatus("deleting");
    try {
      await deleteTrip(id, snapshot.version);
      // A full navigation drops the deleted board from the in-memory route cache.
      window.location.replace("/");
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return onMissing();
      setStatus(error instanceof ApiError && error.status === 409 ? "stale" : "failed");
    }
  }

  return createPortal(
    <dialog ref={dialog} className={styles.confirm} aria-labelledby={uid} aria-describedby={uid + "-effect"}
      onCancel={event => { event.preventDefault(); if (!deleting) close(); }}>
      <h2 id={uid}>Delete itinerary?</h2>
      <p id={uid + "-effect"}>This permanently deletes <strong>{snapshot.title}</strong> and its chats for everyone.
        The shared link will stop working. You can’t undo this.</p>
      {!deleting && stale && <p role="alert" className="error">The itinerary changed. Reload and check the latest version before deleting.</p>}
      {!stale && status === "failed" && <p role="alert" className="error">Couldn’t confirm deletion. Check your connection and reload the trip.</p>}
      <div className={styles.actions}>
        <button type="button" className="btn btn-quiet" disabled={deleting} onClick={close}>Cancel</button>
        <button type="button" className={"btn " + styles.delete} disabled={disabled || deleting || stale} onClick={remove}>
          {deleting ? "Deleting…" : "Delete itinerary"}
        </button>
      </div>
    </dialog>, document.body,
  );
}
