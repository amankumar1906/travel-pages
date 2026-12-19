"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Trash2, X } from "lucide-react";
import { LIMITS, normalizeTime, samePin, type Pin } from "@itinerary/schema";
import type { Stop, StopFields } from "@/lib/editor";
import { LocationField } from "./LocationField";
import styles from "./stop-dialog.module.css";

type Props = {
  anchor: string;
  onSave: (fields: StopFields) => void;
  onClose: () => void;
} & (
  | { stop: Stop; onDelete: () => void; dayLabel?: never }
  | { dayLabel: string; stop?: never; onDelete?: never }
);

export function StopDialog({ anchor, stop, dayLabel, onSave, onDelete, onClose }: Props) {
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const time = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<"name" | "time" | null>(null);
  const [hasTime, setHasTime] = useState(Boolean(stop?.time));
  const [address, setAddress] = useState(stop?.address ?? "");
  const [pin, setPin] = useState<Pin | undefined>(stop?.pin);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    name.current?.focus({ preventScroll: true });
    // Closing before unmount lets the browser restore the exact card or Add button.
    return () => element.close();
  }, []);

  function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const title = name.current!.value.trim();
    const clock = time.current!;
    if (!title) {
      setError("name");
      name.current?.focus();
      return;
    }
    const at = clock.value ? normalizeTime(clock.value) : "";
    if (!clock.validity.valid || at === null) {
      setError("time");
      clock.focus();
      return;
    }

    const fields = {
      name: title,
      time: at,
      address: address.trim(),
      notes: String(form.get("notes")).trim(),
    };
    const changedPin = !samePin(pin, stop?.pin);
    if (!stop || changedPin || Object.entries(fields).some(([key, value]) => value !== (stop[key as keyof StopFields] ?? ""))) {
      onSave(changedPin || (pin && stop?.address !== fields.address) ? { ...fields, pin: pin ?? null } : fields);
    }
    onClose();
  }

  // Mount outside the board so the dialog cannot inherit column scrolling or drag styles.
  return createPortal(
    <dialog
      ref={dialog} data-editing={anchor}
      className={styles.dialog}
      aria-labelledby={uid + "-title"}
      aria-describedby={dayLabel ? uid + "-day" : undefined}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <form className={styles.form} onSubmit={submit} noValidate>
        <div className={styles.header}>
          <h2 id={uid + "-title"}>{stop ? "Edit stop" : "Add stop"}</h2>
          {dayLabel && <span id={uid + "-day"}>{dayLabel}</span>}
          <button type="button" className={styles.close} aria-label="Close" onClick={onClose}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.row}>
          <div className="field">
            <label className="label" htmlFor={uid + "-name"}>Name</label>
            <input
              ref={name}
              className="input"
              id={uid + "-name"}
              name="name"
              autoComplete="off"
              required
              maxLength={LIMITS.name}
              defaultValue={stop?.name}
              aria-invalid={error === "name" || undefined}
              aria-describedby={error === "name" ? uid + "-name-error" : undefined}
              onChange={() => {
                if (error === "name") setError(null);
                if (pin?.source === "auto") setPin(undefined);
              }}
            />
            {error === "name" && (
              <p className="error" id={uid + "-name-error"} role="alert">
                {stop ? "A stop needs a name." : "Give the stop a name."}
              </p>
            )}
          </div>
          <div className="field">
            <div className={styles.timeLabel}>
              <label className="label" htmlFor={uid + "-time"}>
                Time {!hasTime && <span className="optional">(optional)</span>}
              </label>
              {hasTime && (
                <button
                  type="button"
                  aria-label="Clear time"
                  onClick={() => {
                    time.current!.value = "";
                    time.current?.focus();
                    setHasTime(false);
                    if (error === "time") setError(null);
                  }}
                >
                  Clear
                </button>
              )}
            </div>
            <input
              ref={time}
              className="input"
              id={uid + "-time"}
              name="time"
              type="time"
              defaultValue={stop?.time}
              aria-invalid={error === "time" || undefined}
              aria-describedby={error === "time" ? uid + "-time-error" : undefined}
              onChange={(event) => {
                setHasTime(Boolean(event.target.value));
                if (error === "time") setError(null);
              }}
            />
            {error === "time" && (
              <p className="error" id={uid + "-time-error"} role="alert">Enter a complete time.</p>
            )}
          </div>
        </div>

        <LocationField stop={stop} name={name} address={address} pin={pin}
          onName={value => {
            if (name.current) name.current.value = value.slice(0, LIMITS.name);
            setError(null);
          }}
          onChange={(text, next) => { setAddress(text); setPin(next); }} />
        <div className="field">
          <label className="label" htmlFor={uid + "-notes"}>
            Notes <span className="optional">(optional)</span>
          </label>
          <textarea
            className="input"
            id={uid + "-notes"}
            name="notes"
            rows={3}
            maxLength={LIMITS.notes}
            defaultValue={stop?.notes}
          />
        </div>

        <div className={styles.actions}>
          {onDelete && (
            <button type="button" className={"btn " + styles.remove} onClick={onDelete} aria-label="Delete">
              <Trash2 size={16} aria-hidden="true" /><span>Delete</span>
            </button>
          )}
          <button type="button" className="btn btn-quiet" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">{stop ? "Save changes" : "Add stop"}</button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
