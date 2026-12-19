"use client";

import { useEffect, useId, useRef, useState } from "react";
import { GripVertical } from "lucide-react";
import type { Stop, StopFields } from "@/lib/editor";
import { StopDialog } from "./StopDialog";
import { StopSummary } from "./StopSummary";
import styles from "./editor.module.css";

export type FocusTarget = "toggle" | "handle";

type Props = {
  stop: Stop;
  index: number;
  lifted: boolean;
  changed: boolean;
  insertBefore: boolean;
  indicator?: React.ReactNode;
  /** Set by the editor after a move or restore, so focus follows the stop. */
  focusTarget: FocusTarget | null;
  onFocused: () => void;
  onUpdate: (patch: Partial<StopFields>) => void;
  onDelete: () => void;
};

export function StopItem({
  stop,
  index,
  changed,
  lifted,
  insertBefore,
  indicator,
  focusTarget,
  onFocused,
  onUpdate,
  onDelete,
}: Props) {
  const uid = useId();
  const handleRef = useRef<HTMLButtonElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!focusTarget) return;
    const target = focusTarget === "handle" ? handleRef.current : toggleRef.current;
    target?.focus({ preventScroll: true });
    if (focusTarget === "handle") {
      target?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    }
    onFocused();
  }, [focusTarget, onFocused]);

  return (
    <li
      className={styles.stop}
      data-row={index}
      data-changed={changed || undefined}
      data-lifted={lifted || undefined}
      data-before={insertBefore || undefined}
    >
      <button
        ref={toggleRef}
        type="button"
        className={styles.summary}
        data-summary=""
        aria-haspopup="dialog"
        onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          setEditing(true);
        }}
      >
        <StopSummary stop={stop} />
      </button>
      <button
        type="button"
        ref={handleRef}
        className={styles.grip}
        data-handle=""
        title="Drag to move, or press Space and use the arrow keys"
        aria-label={"Drag " + stop.name}
        aria-pressed={lifted}
        aria-describedby={uid + "-drag"}
      >
        <GripVertical size={18} aria-hidden="true" />
      </button>
      <span className="visually-hidden" id={uid + "-drag"}>
        Space to pick up. Left or right to change day. Up or down to reorder. Enter to drop. Escape to cancel.
      </span>
      {editing && (
        <StopDialog
          stop={stop}
          onSave={onUpdate}
          onDelete={onDelete}
          onClose={() => setEditing(false)}
        />
      )}
      {indicator}
    </li>
  );
}
