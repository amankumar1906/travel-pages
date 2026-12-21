import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { Link } from "react-router";
import { formatDay } from "@itinerary/schema";
import { kyoto } from "@itinerary/shared/kyoto";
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
        <img key={selected} className="fill-image" src={covers[selected]} alt="" loading="lazy" />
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
      <Link to={"/example#day-" + (selected + 1)}>
        View {formatDay(day.date)} in the itinerary <ArrowUpRight size={17}/>
      </Link>
    </div>
  );
}
