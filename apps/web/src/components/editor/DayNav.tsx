"use client";

import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from "react";
import type { DayDoc } from "@/lib/editor";
import { formatDay } from "@itinerary/schema";
import styles from "./editor.module.css";

type Props = {
  days: DayDoc[];
  board: RefObject<HTMLOListElement | null>;
  target?: number;
  active: number;
  setActive: Dispatch<SetStateAction<number>>;
  onSelect: (index: number) => void;
};

export function DayNav({ days, board, target, onSelect, active, setActive }: Props) {
  const nav = useRef<HTMLElement>(null);

  useEffect(() => {
    const list = board.current!;
    function track() {
      const count = list.children.length;
      if (count < 2) return setActive(0);
      const step = list.children[1].getBoundingClientRect().left - list.children[0].getBoundingClientRect().left;
      if (step <= 0 || list.scrollWidth <= list.clientWidth + 1) return;
      const left = Math.max(0, Math.min(list.scrollLeft, list.scrollWidth - list.clientWidth));
      const leading = Math.min(count - 1, Math.round(left / step));
      // The last visible columns share a scroll position. Keep the chosen
      // day there, and follow the leading column when the board moves away.
      const atEnd = left + list.clientWidth >= list.scrollWidth - 2;
      setActive(current => atEnd && current >= leading && current < count ? current : leading);
    }
    const observer = new ResizeObserver(track);
    observer.observe(list);
    if (list.firstElementChild) observer.observe(list.firstElementChild);
    list.addEventListener("scroll", track, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", track);
    };
  }, [board, days.length, setActive]);

  useEffect(() => {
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
