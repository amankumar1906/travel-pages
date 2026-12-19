"use client";

import { useEffect, useRef, useState } from "react";
import { formatDay } from "@itinerary/schema";
import type { DayDoc } from "@/lib/editor";
import { dayCover, DayPhoto } from "./DayPhoto";
import styles from "./editor.module.css";

export function DayNav({ days }: { days: DayDoc[] }) {
  const [active, setActive] = useState(0);
  const nav = useRef<HTMLElement>(null);

  useEffect(() => {
    const container = nav.current!;
    const sections = Array.from(container.parentElement!.querySelectorAll("li[id^='day-']"));
    let frame = 0;
    function update() {
      frame = 0;
      const end = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      const next = sections.findIndex(el => el.getBoundingClientRect().top > Math.max(158, window.innerHeight * 0.34));
      setActive(end || next === -1 ? sections.length - 1 : Math.max(0, next - 1));
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }
    const observer = new ResizeObserver(schedule);
    for (const section of sections) observer.observe(section);
    window.addEventListener("scroll", schedule, { passive: true });
    return () => {
      window.removeEventListener("scroll", schedule);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);

  useEffect(() => {
    const list = nav.current!;
    const link = list.querySelector<HTMLElement>("[aria-current]");
    if (!link) return;
    // Keep a long strip of days in view without moving the document.
    if (link.offsetLeft < list.scrollLeft || link.offsetLeft + link.offsetWidth > list.scrollLeft + list.clientWidth) {
      list.scrollLeft = link.offsetLeft - 12;
    }
    if (link.offsetTop < list.scrollTop || link.offsetTop + link.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = link.offsetTop - 12;
    }
  }, [active]);

  return (
    <nav aria-label="Itinerary days" ref={nav} className={styles.nav}>
      <p>Itinerary</p>
      {days.map((day, i) => (
        <a key={i} href={"#day-" + (i + 1)} aria-current={i === active ? "location" : undefined}>
          <span className={styles.thumbnail}><DayPhoto cover={dayCover(i, day.cover)} sizes="56px" /></span>
          <span>Day {i + 1}<time dateTime={day.date}>{formatDay(day.date)}</time></span>
        </a>
      ))}
    </nav>
  );
}
