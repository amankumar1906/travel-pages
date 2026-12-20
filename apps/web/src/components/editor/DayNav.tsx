"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import type { DayDoc } from "@/lib/editor";
import { formatDay } from "@itinerary/schema";
import styles from "./editor.module.css";

type Props = {
  days: DayDoc[];
  target?: number;
  active: number;
  onSelect: (index: number) => void;
};

// Zoom changes the column width even when the viewport stays the same.
// Use the same measurement for the tabs, scrollbar and first-visit hint.
export function useDayNavigation(board: RefObject<HTMLOListElement | null>, count: number) {
  const [active, setActive] = useState(0);
  const [overflow, setOverflow] = useState(false);
  useLayoutEffect(() => {
    const list = board.current!;
    function track() {
      // A fractional grid can round up by one CSS pixel.
      const scrollable = list.scrollWidth > list.clientWidth + 1;
      setOverflow(scrollable);
      if (count < 2) return setActive(0);
      if (!scrollable) return;
      const step = list.children[1].getBoundingClientRect().left - list.children[0].getBoundingClientRect().left;
      if (step <= 0) return;
      const left = Math.max(0, Math.min(list.scrollLeft, list.scrollWidth - list.clientWidth));
      const leading = Math.min(count - 1, Math.round(left / step));
      // The last visible columns share a scroll position. Keep the chosen
      // day there, and follow the leading column when the board moves away.
      const atEnd = left + list.clientWidth >= list.scrollWidth - 2;
      setActive(current => atEnd && current >= leading && current < count ? current : leading);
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
  return { active, setActive, overflow };
}

export function DayNav({ days, target, onSelect, active }: Props) {
  const nav = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const list = nav.current!;
    const link = list.children[active] as HTMLElement | undefined;
    if (!link) return;
    if (link.offsetLeft < list.scrollLeft || link.offsetLeft + link.offsetWidth > list.scrollLeft + list.clientWidth) {
      list.scrollLeft = link.offsetLeft;
    }
  }, [active]);

  return (
    <nav aria-label="Itinerary days" ref={nav} className={styles.nav}>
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
    </nav>
  );
}
