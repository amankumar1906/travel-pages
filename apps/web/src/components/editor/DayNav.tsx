"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import type { DayDoc } from "@/lib/editor";
import { formatDay } from "@itinerary/schema";
import styles from "./editor.module.css";

type Props = {
  days: DayDoc[];
  board: RefObject<HTMLOListElement | null>;
  target?: number;
};

export function DayNav({ days, board, target }: Props) {
  const [active, setActive] = useState(0);
  const nav = useRef<HTMLElement>(null);

  useEffect(() => {
    const list = board.current!;
    function track() {
      if (list.children.length < 2) return;
      const step = list.children[1].getBoundingClientRect().left - list.children[0].getBoundingClientRect().left;
      const end = list.scrollLeft > 0 && list.scrollLeft + list.clientWidth >= list.scrollWidth - 2;
      setActive(end ? list.children.length - 1 : Math.round(list.scrollLeft / step) || 0);
    }
    const observer = new ResizeObserver(track);
    observer.observe(list);
    list.addEventListener("scroll", track, { passive: true });
    return () => {
      observer.disconnect();
      list.removeEventListener("scroll", track);
    };
  }, [board]);

  useEffect(() => {
    const list = nav.current!;
    const link = list.children[active] as HTMLElement | undefined;
    if (!link) return;
    if (link.offsetLeft < list.scrollLeft || link.offsetLeft + link.offsetWidth > list.scrollLeft + list.clientWidth) {
      list.scrollLeft = link.offsetLeft - 12;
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
            const el = board.current!.children[i].querySelector("header");
            el?.scrollIntoView({ block: "nearest", inline: "start" });
          }}
        >
          Day {i + 1}
        </a>
      ))}
    </nav>
  );
}
