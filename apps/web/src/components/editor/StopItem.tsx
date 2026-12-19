"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Stop, StopFields } from "@/lib/editor";
import { LIMITS, normalizeTime } from "@itinerary/schema";
import { GripVertical, ChevronUp } from "lucide-react";
import { StopSummary } from "./StopSummary";
import { AutoTextarea } from "./AutoTextarea";
import { ArrowDown, ArrowUp, ChevronDown, Trash } from "./icons";
import styles from "./editor.module.css";

export type FocusTarget = "toggle" | "up" | "down" | "handle";

type Props = {
  stop: Stop;
  index: number;
  lifted: boolean;
  insertBefore: boolean;
  isFirst: boolean;
  isLast: boolean;
  /** Days this stop could move to, the current day left out. */
  otherDays: ReadonlyArray<{ index: number; label: string }>;
  open: boolean;
  /** Set by the editor after a move or restore, so focus follows the stop. */
  focusTarget: FocusTarget | null;
  onFocused: () => void;
  onToggle: () => void;
  onUpdate: (patch: Partial<StopFields>) => void;
  onMove: (by: -1 | 1) => void;
  onMoveToDay: (day: number) => void;
  onDelete: () => void;
};

export function StopItem({
  stop,
  index,
  lifted,
  insertBefore,
  isFirst,
  isLast,
  otherDays,
  open,
  focusTarget,
  onFocused,
  onToggle,
  onUpdate,
  onMove,
  onMoveToDay,
  onDelete,
}: Props) {
  const uid = useId();
  const handleRef = useRef<HTMLButtonElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const upRef = useRef<HTMLButtonElement>(null);
  const downRef = useRef<HTMLButtonElement>(null);

  // A name or time that cannot be saved stays in the field as a draft, with a
  // message, while the document keeps the last good value.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [timeDraft, setTimeDraft] = useState<string | null>(null);

  useEffect(() => {
    if (!focusTarget) return;
    const wanted = focusTarget === "handle" ? handleRef.current :
      focusTarget === "up" ? upRef.current : focusTarget === "down" ? downRef.current : null;
    const target = wanted && !wanted.disabled ? wanted : toggleRef.current;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
    onFocused();
  }, [focusTarget, onFocused]);

  useEffect(() => {
    if (!open) return;
    const card = toggleRef.current?.closest("li");
    if (card && card.getBoundingClientRect().bottom > window.innerHeight - 16) {
      card.scrollIntoView({ block: "start", inline: "nearest" });
    }
  }, [open]);

  function closeDetails() {
    onToggle();
    toggleRef.current?.focus({ preventScroll: true });
    toggleRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  const detailsId = `${uid}-details`;

  return (
    <li
      className={styles.stop}
      data-row={index}
      data-open={open || undefined}
      data-lifted={lifted || undefined}
      data-before={insertBefore || undefined}
      onKeyDown={event => {
        if (open && !lifted && event.key === "Escape") closeDetails();
      }}
    >
      <button
        ref={toggleRef}
        type="button"
        className={styles.summary}
        data-summary=""
        aria-expanded={open}
        aria-controls={detailsId}
        onClick={onToggle}
      >
        <StopSummary stop={stop} />
      </button>
      <button
        type="button"
        ref={handleRef}
        className={styles.grip}
        data-handle=""
        onClick={onToggle}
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

      {open && (
        <div id={detailsId} className={styles.details} role="group" aria-label={`${stop.name} details`}>
          <div className={styles.detailGrid}>
            <div className="field">
              <div className={styles.fieldHead}>
                <label className="label" htmlFor={`${uid}-name`}>
                  Name
                </label>
              </div>
              <input
                id={`${uid}-name`}
                className="input"
                type="text"
                autoComplete="off"
                maxLength={LIMITS.name}
                required
                value={nameDraft ?? stop.name}
                onChange={(event) => {
                  const value = event.target.value;
                  if (!value.trim()) {
                    setNameDraft(value);
                    return;
                  }
                  setNameDraft(null);
                  onUpdate({ name: value });
                }}
                onBlur={() => setNameDraft(null)}
                aria-invalid={nameDraft !== null ? true : undefined}
                aria-describedby={nameDraft !== null ? `${uid}-name-error` : undefined}
              />
              {nameDraft !== null && (
                <p id={`${uid}-name-error`} className="error">
                  A stop needs a name. Still saved as “{stop.name.trim()}”.
                </p>
              )}
            </div>

            <div className="field">
              <div className={styles.fieldHead}>
                <label className="label" htmlFor={`${uid}-time`}>
                  Time <span className="optional">(optional)</span>
                </label>
                {stop.time && (
                  <button
                    type="button"
                    className={styles.linkButton}
                    onClick={() => {
                      setTimeDraft(null);
                      onUpdate({ time: "" });
                    }}
                  >
                    Clear<span className="visually-hidden"> time</span>
                  </button>
                )}
              </div>
              <input
                id={`${uid}-time`}
                className="input"
                type="time"
                value={timeDraft ?? stop.time ?? ""}
                onChange={(event) => {
                  const value = event.target.value;
                  const time = value === "" ? "" : normalizeTime(value);
                  if (time === null) {
                    setTimeDraft(value);
                    return;
                  }
                  setTimeDraft(null);
                  onUpdate({ time });
                }}
                onBlur={() => setTimeDraft(null)}
                aria-invalid={timeDraft !== null ? true : undefined}
                aria-describedby={timeDraft !== null ? `${uid}-time-error` : undefined}
              />
              {timeDraft !== null && (
                <p id={`${uid}-time-error`} className="error">
                  Use 24-hour HH:MM, like 13:00.
                </p>
              )}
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
              value={stop.address ?? ""}
              onChange={(event) => onUpdate({ address: event.target.value })}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor={`${uid}-notes`}>
              Notes <span className="optional">(optional)</span>
            </label>
            <AutoTextarea
              id={`${uid}-notes`}
              className={`input ${styles.notes}`}
              rows={2}
              maxLength={LIMITS.notes}
              value={stop.notes ?? ""}
              onChange={(event) => onUpdate({ notes: event.target.value })}
            />
          </div>

          <div className={styles.stopActions}>
            <button
              ref={upRef}
              type="button"
              className="btn btn-quiet btn-small"
              disabled={isFirst}
              aria-label={`Move ${stop.name} up`}
              onClick={() => onMove(-1)}
            >
              <ArrowUp />
              Up
            </button>
            <button
              ref={downRef}
              type="button"
              className="btn btn-quiet btn-small"
              disabled={isLast}
              aria-label={`Move ${stop.name} down`}
              onClick={() => onMove(1)}
            >
              <ArrowDown />
              Down
            </button>
            {otherDays.length > 0 && (
              <span className={styles.selectWrap}>
                <select
                  className={`input ${styles.select}`}
                  aria-label={`Move ${stop.name} to another day`}
                  value=""
                  onChange={(event) => {
                    if (event.target.value !== "") onMoveToDay(Number(event.target.value));
                  }}
                >
                  <option value="">Move to day…</option>
                  {otherDays.map((day) => (
                    <option key={day.index} value={day.index}>
                      {day.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className={styles.selectArrow} />
              </span>
            )}
            <button
              type="button"
              className={`btn btn-small ${styles.danger}`}
              title="Delete stop"
              aria-label={`Delete ${stop.name}`}
              onClick={onDelete}
            >
              <Trash />
              <span className="visually-hidden">Delete</span>
            </button>
          </div>
          <button className={styles.closeDetails} type="button" onClick={closeDetails}>
            <ChevronUp size={16} /> Done
          </button>
        </div>
      )}
    </li>
  );
}
