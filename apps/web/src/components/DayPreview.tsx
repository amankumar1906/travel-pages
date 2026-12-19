"use client";

import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import Image from "next/image";
import { formatDay } from "@itinerary/schema";
import { kyoto } from "@/lib/kyoto";
import temple from "@/assets/kiyomizu.webp";
import river from "@/assets/river.webp";
import street from "@/assets/street.webp";
import blossoms from "@/assets/blossom.webp";
import styles from "./DayPreview.module.css";

const covers = [temple, river, street, blossoms];

export function DayPreview() {
  const [selected, setSelected] = useState(0);
  const day = kyoto.days[selected];
  return (
    <div className={styles.page}>
      <div className={styles.cover}>
        <Image key={selected} src={covers[selected]} alt="" fill sizes="(max-width: 800px) 92vw, 480px"/>
        <h3>Kyoto, Japan</h3>
      </div>
      <div className={styles.days} role="group" aria-label="Preview a day">
        {kyoto.days.map(({ date }, i) => (
          <button key={date} aria-pressed={i === selected} onClick={() => setSelected(i)}>
            Day {i + 1}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        <div className={styles.stops} key={day.date}>
          {day.activities.map((stop) => (
            <p key={stop.name}><time>{stop.time}</time>{stop.name}</p>
          ))}
        </div>
      </div>
      <Link href={"/example#day-" + (selected + 1)}>
        View {formatDay(day.date)} in the itinerary <ArrowUpRight size={17}/>
      </Link>
    </div>
  );
}
