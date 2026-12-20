"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { DayDoc } from "@/lib/editor";
import { formatDay } from "@itinerary/schema";
import styles from "./editor.module.css";

type Props = {
  days: DayDoc[];
  target?: number;
  active: number;
  slide: (direction: -1 | 1) => void;
  atStart: boolean;
  atEnd: boolean;
  onSelect: (index: number) => void;
};

function columnStep(list: HTMLElement) {
  return list.children[1].getBoundingClientRect().left - list.children[0].getBoundingClientRect().left;
}

// Zoom changes the column width even when the viewport stays the same.
// Use the same measurement for the tabs, scrollbar and first-visit hint.
export function useDayNavigation(board: RefObject<HTMLOListElement | null>, count: number) {
  const [active, setActive] = useState(0);
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(true);
  useLayoutEffect(() => {
    const list = board.current!;
    function track() {
      // A fractional grid can round up by one CSS pixel.
      const max = list.scrollWidth - list.clientWidth;
      const left = Math.max(0, Math.min(list.scrollLeft, max));
      const end = left >= max - 1;
      setAtStart(left <= 1);
      setAtEnd(end);
      if (count < 2) return setActive(0);
      if (max <= 1) return;
      const step = columnStep(list);
      if (step <= 0) return;
      const leading = Math.min(count - 1, Math.round(left / step));
      // The last visible columns share a scroll position. Keep the chosen
      // day there, and follow the leading column when the board moves away.
      setActive(current => end && current >= leading && current < count ? current : leading);
    }
    track();
    const observer = new ResizeObserver(track);
    observer.observe(list);
    if (list.firstElementChild) observer.observe(list.firstElementChild);
    list.addEventListener("scroll", track, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", track);
    };
  }, [board, count]);
  // Use the physical column edge rather than the selected tab. Several days
  // can share the final viewport, and an in-between zoom can show half a day.
  function slide(direction: -1 | 1) {
    const list = board.current!;
    const step = columnStep(list);
    if (step <= 0) return;
    const index = direction > 0
      ? Math.floor((list.scrollLeft + 1) / step) + 1
      : Math.ceil((list.scrollLeft - 1) / step) - 1;
    list.scrollTo({ left: index * step, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }
  return { active, setActive, overflow: !atStart || !atEnd, atStart, atEnd, slide };
}

export function DayNav({ days, target, onSelect, active, slide, atStart, atEnd }: Props) {
  const nav = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const list = nav.current!;
    const link = list.children[active] as HTMLElement | undefined;
    if (!link) return;
    if (link.offsetLeft < list.scrollLeft || link.offsetLeft + link.offsetWidth > list.scrollLeft + list.clientWidth) {
      list.scrollLeft = link.offsetLeft;
    }
  }, [active]);

  return (
    <nav aria-label="Itinerary days" className={styles.carousel}>
      <button type="button" aria-label="Previous day" disabled={atStart} onClick={() => slide(-1)}>
        <ChevronLeft size={18} />
      </button>
      <div ref={nav} className={styles.nav}>
        {days.map(({date}, i) => (
          <a key={i} href={"#day-" + (i + 1)} data-jump={i}
            data-over={target === i || undefined}
            aria-label={"Day " + (i + 1) + " " + formatDay(date)}
            aria-current={i === active ? "location" : undefined}
            onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey) return;
              event.preventDefault();
              onSelect(i);
            }}
          >
            Day {i + 1}
          </a>
        ))}
      </div>
      <button type="button" aria-label="Next day" disabled={atEnd} onClick={() => slide(1)}>
        <ChevronRight size={18} />
      </button>
    </nav>
  );
}
