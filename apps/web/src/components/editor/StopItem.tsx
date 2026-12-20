"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight, Clock3, Ellipsis, GripVertical, Info, MessageCircle, Utensils } from "lucide-react";
import type { Stop, StopFields } from "@/lib/editor";
import { StopDialog } from "./StopDialog";
import { StopSummary } from "./StopSummary";
import styles from "./editor.module.css";
import options from "./stop-options.module.css";

export type FocusTarget = "toggle" | "handle";

type Props = {
  stop: Stop;
  anchor: string;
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
  onAsk: (key: string, prompt: string) => void;
};

export function StopItem({
  stop, anchor,
  index,
  changed,
  lifted,
  insertBefore,
  indicator,
  focusTarget,
  onFocused,
  onUpdate,
  onDelete,
  onAsk,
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
      className={styles.stop + " " + options.row}
      data-row={index} data-live={anchor}
      data-changed={changed || undefined}
      data-lifted={lifted || undefined}
      data-before={insertBefore || undefined}
    >
      <button
        ref={toggleRef}
        type="button"
        className={styles.summary}
        data-summary=""
        title={stop.name}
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
      <StopOptions name={stop.name} onAsk={prompt => onAsk(stop.key, prompt)} />
      {editing && (
        <StopDialog
          stop={stop} anchor={anchor}
          onSave={onUpdate}
          onDelete={onDelete}
          onClose={() => setEditing(false)}
        />
      )}
      {indicator}
    </li>
  );
}

const actions = [
  { label: "Find alternatives", icon: ArrowLeftRight, prompt: "Find a nearby alternative to this stop that fits the rest of the day." },
  { label: "Find food nearby", icon: Utensils, prompt: "Suggest a place to eat near this stop and a good time to visit." },
  { label: "Suggest a better time", icon: Clock3, prompt: "What time would work better for this stop given the rest of the day?" },
  { label: "Tell me about this place", icon: Info, prompt: "What should I know before visiting this place?" },
  { label: "Ask Travelbot", icon: MessageCircle, prompt: "" },
];

function StopOptions({ name, onAsk }: { name: string; onAsk: (prompt: string) => void }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [start, setStart] = useState<number | null>(null);

  // The board scrolls horizontally. Position the menu outside it and flip
  // above the trigger when the last stop is near the bottom of the window.
  useLayoutEffect(() => {
    if (start === null) return;
    const panel = menu.current!;
    const button = trigger.current!;
    function place() {
      const { top, bottom, right, left } = button.getBoundingClientRect();
      const width = document.documentElement.clientWidth;
      const height = window.innerHeight;
      if (bottom < 0 || top > height || right < 0 || left > width) return setStart(null);
      const above = bottom + panel.offsetHeight + 12 > height && top > height - bottom;
      const y = above ? top - panel.offsetHeight - 4 : bottom + 4;
      panel.style.top = Math.max(8, Math.min(y, height - panel.offsetHeight - 8)) + "px";
      panel.style.left = Math.max(8, Math.min(right, width - 8) - panel.offsetWidth) + "px";
    }
    function outside(event: Event) {
      const target = event.target as Node;
      if (!button.contains(target) && !panel.contains(target)) setStart(null);
    }
    place();
    (panel.children[start] as HTMLElement).focus({ preventScroll: true });
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [start]);

  function dismiss() {
    setStart(null);
    trigger.current?.focus({ preventScroll: true });
  }

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Tab") return dismiss();
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return dismiss();
    }
    const items = Array.from(event.currentTarget.querySelectorAll("button"));
    const current = items.findIndex(item => item === document.activeElement);
    const index = { ArrowDown: current + 1, ArrowUp: current - 1, Home: 0, End: items.length - 1 }[event.key];
    if (index === undefined) return;
    event.preventDefault();
    items[(index + items.length) % items.length].focus();
  }

  return <>
    <button type="button" ref={trigger} className={options.trigger}
      aria-haspopup="menu" aria-expanded={start !== null} aria-controls={start !== null ? id : undefined}
      aria-label={"More options for " + name} title="More options"
      onClick={() => setStart(start === null ? 0 : null)}
      onKeyDown={event => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
        event.preventDefault();
        setStart(event.key === "ArrowDown" ? 0 : actions.length - 1);
      }}>
      <Ellipsis size={18} aria-hidden="true" />
    </button>
    {start !== null && createPortal(
      <div ref={menu} id={id} role="menu" aria-label={"Travelbot options for " + name}
        className={options.menu} onKeyDown={navigate}>
        {actions.map(({ label, icon: Icon, prompt }) => (
          <button key={label} type="button" role="menuitem" tabIndex={-1}
            onClick={() => { dismiss(); onAsk(prompt); }}>
            <Icon size={16} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>, document.body)}
  </>;
}
