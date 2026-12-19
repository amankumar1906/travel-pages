"use client";

import { useEffect, useRef, useState } from "react";
import type { StopFields } from "@/lib/editor";
import { StopDialog } from "./StopDialog";
import { Plus } from "./icons";
import styles from "./editor.module.css";

type Props = {
  dayLabel: string;
  anchor: string;
  /** Set by the editor when focus should return here, e.g. after a delete. */
  wantsFocus: boolean;
  onFocused: () => void;
  onAdd: (fields: StopFields) => void;
};

export function AddStop({ dayLabel, anchor, wantsFocus, onFocused, onAdd }: Props) {
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!wantsFocus) return;
    openerRef.current?.focus({ preventScroll: true });
    onFocused();
  }, [wantsFocus, onFocused]);

  return (
    <div className={styles.dayFooter}>
      <button
        ref={openerRef}
        type="button"
        className="btn btn-quiet btn-small"
        aria-label={`Add stop to ${dayLabel}`}
        aria-haspopup="dialog"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}
      >
        <Plus />
        Add stop
      </button>
      {open && (
        <StopDialog dayLabel={dayLabel} anchor={anchor} onSave={onAdd} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}
