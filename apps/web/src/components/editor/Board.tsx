"use client";

import {
  createContext, useCallback, useEffect, useRef, useState,
  type KeyboardEvent, type PointerEvent, type ReactNode,
} from "react";
import { LIMITS } from "@itinerary/schema";
import { Columns3, Minus, Plus, Scan, ZoomIn } from "lucide-react";
import type { DayDoc, Stop } from "@/lib/editor";
import { DayNav, useDayNavigation } from "./DayNav";
import { ZoomHint } from "./ZoomHint";
import { StopSummary } from "./StopSummary";
import { useBoardZoom } from "./useBoardZoom";
import { useBoardGestures } from "./useBoardGestures";
import styles from "./editor.module.css";

type Slot = { day: number; index: number };
type Preview = { key: string; target: Slot | null };
export const DragContext = createContext<Preview | null>(null);

type Props = {
  days: DayDoc[];
  children: ReactNode;
  exportAction?: ReactNode;
  onDrop: (key: string, day: number, index: number, keyboard: boolean) => void;
  announce: (message: string) => void;
};

type Pointer = {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  width: number;
};
type Move = {
  source: Slot;
  stop: Stop;
  pointer?: Pointer;
  target: Slot | null;
  active: boolean;
};

function origin(element: Element): Slot | null {
  const row = element.closest<HTMLElement>("[data-row]");
  const column = row?.closest<HTMLElement>("[data-column]");
  if (!column || !row) return null;
  return { day: Number(column.dataset.column), index: Number(row.dataset.row) };
}

function edgeSpeed(position: number, min: number, max: number) {
  const margin = 42;
  const delta = position < min + margin ? position - min - margin : Math.max(0, position - max + margin);
  return Math.max(-16, Math.min(16, delta * 0.4));
}

// Track a proposed slot while the card is in flight. Only a successful drop
// changes the trip, so autosave never receives a half-finished move.
export function Board({ days, children, exportAction, onDrop, announce }: Props) {
  const list = useRef<HTMLOListElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const session = useRef<Move | null>(null);
  const frame = useRef(0);
  const suppressClick = useRef(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [floating, setFloating] = useState<Stop | null>(null);
  const { active, setActive, overflow, atStart, atEnd, slide } = useDayNavigation(list, days.length);
  const count = days.reduce((total, day) => total + day.stops.length, 0);
  const view = useBoardZoom(list, days);
  const overview = view.fit || (!overflow && view.scale < 1);
  function selectDay(index: number) {
    setActive(index);
    view.focusDay(index);
  }
  function resetView() {
    if (view.fit) selectDay(Math.min(active, days.length - 1));
    else view.reset();
  }
  const cancel = useCallback(() => {
    if (!session.current) return;
    session.current = null;
    cancelAnimationFrame(frame.current);
    setFloating(null);
    setPreview(null);
  }, []);
  useBoardGestures(list, (factor, x, y) => {
    if (!session.current) view.zoomBy(factor, x, y);
  }, cancel);

  function length(move: Move, day: number) {
    return days[day].stops.length - Number(move.source.day === day);
  }

  function aim(move: Move, target: Slot | null) {
    if (target && move.source.day !== target.day && length(move, target.day) >= LIMITS.activitiesPerDay) {
      target = null;
    }
    if (move.active && move.target?.day === target?.day && move.target?.index === target?.index) return;
    move.active = true;
    move.target = target;
    setPreview({ key: move.stop.key, target });
    if (target) {
      announce(move.stop.name + ", Day " + (target.day + 1) + ", position " + (target.index + 1) + ".");
    } else {
      announce("Move over a day with space to drop the stop.");
    }
  }

  function finish(commit: boolean) {
    const move = session.current;
    session.current = null;
    cancelAnimationFrame(frame.current);
    if (!move?.active) return;
    setFloating(null);
    setPreview(null);
    if (commit && move.target) {
      onDrop(move.stop.key, move.target.day, move.target.index, !move.pointer);
    } else {
      announce("Move cancelled.");
      if (!move.pointer) list.current?.children[move.source.day].scrollIntoView({ block: "nearest", inline: "nearest" });
    }
  }

  useEffect(() => {
    function escape(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape" && session.current?.pointer) cancel();
    }
    window.addEventListener("keydown", escape);
    window.addEventListener("blur", cancel);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("blur", cancel);
      cancel();
    };
  }, [cancel]);

  function destination(move: Move, x: number, y: number): Slot | null {
    const board = list.current!;
    const over = document.elementFromPoint(x, y);
    const jump = over?.closest<HTMLElement>("[data-jump]");
    if (jump && board.parentElement?.contains(jump)) {
      const day = Number(jump.dataset.jump);
      return { day, index: length(move, day) };
    }
    // A sticky toolbar can sit over the board while a long day is open.
    if (!over || !board.contains(over)) return null;
    const area = board.getBoundingClientRect();
    if (x < area.left || x > area.right || y < area.top || y > area.bottom) return null;
    const columns = Array.from(board.children);
    const first = columns[0].getBoundingClientRect();
    const pitch = columns[1] ? columns[1].getBoundingClientRect().left - first.left : first.width;
    const day = Math.round((x - first.left - first.width / 2) / pitch);
    if (!columns[day]) return null;
    const rows = columns[day].querySelectorAll<HTMLElement>("[data-row]");
    let index = 0;
    for (const row of rows) {
      if (move.source.day === day && move.source.index === Number(row.dataset.row)) continue;
      const rect = row.getBoundingClientRect();
      if (y < rect.top + rect.height / 2) break;
      index++;
    }
    return { day, index };
  }

  function position(move: Move, pointer: Pointer) {
    const el = ghost.current!;
    el.style.width = pointer.width / view.scale + "px";
    el.style.transform = "translate3d(" + (pointer.x - pointer.dx) + "px," +
      (pointer.y - pointer.dy) + "px,0) scale(" + view.scale + ") rotate(-2deg)";
    aim(move, destination(move, pointer.x, pointer.y));
  }

  function followEdges() {
    const move = session.current;
    const board = list.current;
    if (!move?.pointer || !board) return;
    const { x, y } = move.pointer;
    const area = board.getBoundingClientRect();
    const horizontal = y >= area.top && y <= area.bottom ? edgeSpeed(x, area.left, area.right) : 0;
    const vertical = edgeSpeed(y, 74, window.innerHeight);
    if (horizontal || vertical) {
      board.scrollLeft += horizontal;
      window.scrollBy({ top: vertical, behavior: "instant" });
      position(move, move.pointer);
    }
    frame.current = requestAnimationFrame(followEdges);
  }

  function pointerDown(event: PointerEvent<HTMLOListElement>) {
    suppressClick.current = false;
    if (!event.isPrimary || event.button !== 0 || session.current || list.current?.hasAttribute("data-panning")) return;
    const grip = (event.target as Element).closest<HTMLElement>(
      event.pointerType === "mouse" ? "[data-handle], [data-summary]" : "[data-handle]",
    );
    const source = grip && origin(grip);
    if (!grip || !source) return;
    const rect = grip.closest("[data-row]")!.getBoundingClientRect();
    const { clientX: x, clientY: y } = event;
    grip.setPointerCapture(event.pointerId);
    session.current = {
      source, active: false, target: null, stop: days[source.day].stops[source.index],
      pointer: {
        id: event.pointerId, startX: x, startY: y, x, y,
        dx: x - rect.left, dy: y - rect.top, width: rect.width,
      },
    };
  }

  function pointerMove(event: PointerEvent<HTMLOListElement>) {
    const move = session.current;
    if (!move?.pointer || move.pointer.id !== event.pointerId) return;
    const p = move.pointer;
    p.x = event.clientX;
    p.y = event.clientY;
    if (!move.active) {
      if (Math.hypot(p.x - p.startX, p.y - p.startY) < 6) return;
      suppressClick.current = true;
      setFloating(move.stop);
      frame.current = requestAnimationFrame(followEdges);
    }
    position(move, p);
  }

  function keyDown(event: KeyboardEvent<HTMLOListElement>) {
    const handle = (event.target as Element).closest("[data-handle]");
    const source = handle && origin(handle);
    if (!source || session.current?.pointer) return;
    const move = session.current;
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      if (event.repeat) return;
      if (move) return finish(true);
      const start = { source, stop: days[source.day].stops[source.index], active: false, target: null };
      session.current = start;
      aim(start, source);
      return;
    }
    if (!move) return;
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      return finish(false);
    }
    if (!event.key.startsWith("Arrow")) return;
    event.preventDefault();
    const { day, index } = move.target ?? source;
    const nextDay = day + Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
    if (!days[nextDay]) return;
    if (nextDay !== source.day && length(move, nextDay) >= LIMITS.activitiesPerDay) {
      announce("Day " + (nextDay + 1) + " is full.");
      return;
    }
    const next = index + Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
    const slot = Math.min(length(move, nextDay), Math.max(0, next));
    aim(move, { day: nextDay, index: slot });
    const column = list.current!.children[nextDay];
    const rows = column.querySelectorAll("[data-row]");
    (rows[slot] ?? rows[rows.length - 1] ?? column.querySelector("header"))?.scrollIntoView({
      block: "nearest", inline: "nearest", behavior: "instant",
    });
  }

  return (
    <div data-live="board" className={styles.board} data-count={Math.min(days.length, 5)}
      data-export={exportAction ? "" : undefined} data-dragging={preview ? "" : undefined}>
      <div className={styles.boardTools}>
        {overflow && !view.fit && days.length > 1 && (
          <DayNav days={days} target={preview?.target?.day} onSelect={selectDay} active={active}
            atStart={atStart} atEnd={atEnd} slide={slide} />
        )}
        <div className={styles.overviewHint}>
          <strong>{count} {count === 1 ? "stop" : "stops"}</strong>
          <span>Select a day to zoom in</span>
        </div>
        {days.length > 1 && (overflow || overview) && (
          <button type="button" className={styles.viewSwitch} disabled={!!preview}
            aria-label={overview ? "Back to day view" : `View all ${days.length} days`}
            title={overview ? "Return to 100%" : "Zoom out to see the entire trip"}
            onClick={overview ? () => selectDay(Math.min(active, days.length - 1)) : view.fitAll}>
            {overview ? <><ZoomIn size={17} />Day view</> : <>
              <Columns3 size={17} /><span><span className={styles.viewVerb}>View </span>all {days.length} days</span>
            </>}
          </button>
        )}
        {exportAction}
      </div>
      <DragContext.Provider value={preview}>
        <ol
          ref={list} className={styles.days} aria-label="Trip itinerary" data-overflow={overflow ? "" : undefined}
          onPointerDown={pointerDown} onPointerMove={pointerMove}
          onPointerUp={event => {
            const move = session.current;
            if (move?.pointer?.id !== event.pointerId) return;
            if (move.active) aim(move, destination(move, event.clientX, event.clientY));
            finish(true);
          }}
          onPointerCancel={() => finish(false)}
          onLostPointerCapture={() => { if (session.current?.pointer) finish(false); }}
          onClickCapture={event => {
            if (suppressClick.current && event.detail) {
              event.preventDefault();
              event.stopPropagation();
              suppressClick.current = false;
            } else if (view.scale < 1) {
              const focus = (event.target as Element).closest<HTMLElement>("[data-focus-day]");
              if (focus) selectDay(Number(focus.dataset.focusDay));
            }
          }}
          onKeyDown={keyDown}
          onBlur={() => { if (session.current && !session.current.pointer) finish(false); }}
        >
          {children}
        </ol>
      </DragContext.Provider>
      <div role="group" aria-label="Board zoom" className={styles.zoomTools}>
        {exportAction && days.length > 1 && (
          <ZoomHint days={days.length} eligible={overflow && !preview} zoomed={view.fit || view.scale !== 1}
            onFit={view.fitAll} />
        )}
        <button type="button" aria-label="Zoom out" title="Zoom out" disabled={!view.canShrink || !!preview}
          onClick={() => view.step(-1)}><Minus size={17} /></button>
        <button type="button" aria-label="Reset zoom" title="Reset to 100%" className={styles.percent}
          disabled={!!preview} onClick={resetView}>
          <span aria-live="polite">{Math.max(1, Math.round(view.scale * 100))}%</span>
        </button>
        <button type="button" aria-label="Zoom in" title="Zoom in" disabled={!view.canGrow || !!preview}
          onClick={() => view.step(1)}><Plus size={17} /></button>
        <button type="button" aria-label="Fit all days" title={view.fit ? "Return to 100%" : "Fit all days"}
          aria-pressed={view.fit} disabled={!!preview} onClick={view.fit ? resetView : view.fitAll}>
          <Scan size={18} /><span>Fit all</span>
        </button>
      </div>
      <div aria-hidden="true" ref={ghost} className={styles.ghost} hidden={!floating}>
        {floating && <div className={styles.summary}><StopSummary stop={floating} /></div>}
      </div>
    </div>
  );
}
