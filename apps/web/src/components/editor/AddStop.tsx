"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { StopFields } from "@/lib/editor";
import { LIMITS } from "@itinerary/schema";
import { Plus } from "./icons";
import styles from "./editor.module.css";

type Props = {
  dayLabel: string;
  /** Set by the editor when focus should return here, e.g. after a delete. */
  wantsFocus: boolean;
  onFocused: () => void;
  onAdd: (fields: StopFields) => void;
};

const EMPTY: StopFields = { name: "", time: "", address: "", notes: "" };

export function AddStop({ dayLabel, wantsFocus, onFocused, onAdd }: Props) {
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState<StopFields>(EMPTY);
  const [missingName, setMissingName] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!wantsFocus) return;
    (openerRef.current ?? doneRef.current)?.focus();
    onFocused();
  }, [wantsFocus, onFocused]);

  function set(field: keyof StopFields, value: string) {
    setFields((current) => ({ ...current, [field]: value }));
    if (field === "name") setMissingName(false);
  }

  function close() {
    setOpen(false);
    setFields(EMPTY);
    setMissingName(false);
    // The opener only exists again after this render.
    requestAnimationFrame(() => openerRef.current?.focus());
  }

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!fields.name.trim()) {
      setMissingName(true);
      nameRef.current?.focus();
      return;
    }
    onAdd(fields);
    // Stay open with a clean form so several stops can be typed in a row.
    setFields(EMPTY);
    nameRef.current?.focus();
  }

  if (!open) {
    return (
      <div className={styles.dayFooter}>
        <button
          ref={openerRef}
          type="button"
          className="btn btn-quiet btn-small"
          aria-label={`Add stop to ${dayLabel}`}
          onClick={() => setOpen(true)}
        >
          <Plus />
          Add stop
        </button>
      </div>
    );
  }

  return (
    <form
      className={styles.addForm}
      aria-label={`Add stop to ${dayLabel}`}
      onSubmit={handleSubmit}
      onKeyDown={(event) => {
        if (event.key === "Escape") close();
      }}
      noValidate
    >
      <div className={styles.detailGrid}>
        <div className="field">
          <div className={styles.fieldHead}>
            <label className="label" htmlFor={`${uid}-name`}>
              Name
            </label>
          </div>
          <input
            ref={nameRef}
            id={`${uid}-name`}
            className="input"
            type="text"
            autoComplete="off"
            maxLength={LIMITS.name}
            required
            // Opening the form is a request to type, so start in the name.
            autoFocus
            value={fields.name}
            onChange={(event) => set("name", event.target.value)}
            aria-invalid={missingName ? true : undefined}
            aria-describedby={missingName ? `${uid}-name-error` : undefined}
          />
          {missingName && (
            <p id={`${uid}-name-error`} className="error">
              Give the stop a name.
            </p>
          )}
        </div>
        <div className="field">
          <div className={styles.fieldHead}>
            <label className="label" htmlFor={`${uid}-time`}>
              Time <span className="optional">(optional)</span>
            </label>
          </div>
          <input
            id={`${uid}-time`}
            className="input"
            type="time"
            value={fields.time}
            onChange={(event) => set("time", event.target.value)}
          />
        </div>
      </div>
      <div className="field">
        <label className="label" htmlFor={`${uid}-address`}>
          Address <span className="optional">(optional)</span>
        </label>
        <input
          id={`${uid}-address`}
          className="input"
          type="text"
          autoComplete="off"
          maxLength={LIMITS.address}
          value={fields.address}
          onChange={(event) => set("address", event.target.value)}
        />
      </div>
      <div className={styles.stopActions}>
        <button type="submit" className="btn btn-primary btn-small">
          Add stop
        </button>
        <button ref={doneRef} type="button" className="btn btn-quiet btn-small" onClick={close}>
          Done
        </button>
      </div>
    </form>
  );
}
