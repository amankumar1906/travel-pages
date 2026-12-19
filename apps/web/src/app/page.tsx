import Image from "next/image";
import Link from "next/link";
import { ArrowDown, ArrowUpRight, Plus } from "lucide-react";
import { TripActions } from "@/components/TripActions";
import { Wordmark } from "@/components/Wordmark";
import { Postmark } from "@/components/Postmark";
import { DayPreview } from "@/components/DayPreview";
import inari from "@/assets/inari.webp";
import bamboo from "@/assets/grove.webp";
import pagoda from "@/assets/yasaka.webp";
import matcha from "@/assets/matcha.webp";
import spring from "@/assets/spring.webp";
import styles from "./page.module.css";

const prints = [
  { image: inari, caption: "Fushimi Inari", day: 1 },
  { image: bamboo, caption: "Arashiyama", day: 2 },
  { image: pagoda, caption: "Higashiyama", day: 3 },
  { image: matcha, caption: "Tea in Gion", day: 3 },
  { image: spring, caption: "Kyoto in bloom", day: 4 },
];

const questions = [
  ["Do I need an account?", "No. Create a trip or open a plan and start editing. Each itinerary has its own link. Bookmark it to come back on this device, or open it on another one."],
  ["Can we plan together?", "Yes. Copy your trip link and send it to your group. You’ll see who’s editing, where they’re pointing and their saved changes. Open Trip chat to pick a display name and talk to each other."],
  ["Can I bring in a plan from any AI chat?", "Yes. Select Open itinerary, then Copy prompt. Paste it into the chat where you’re planning your trip. Answer any follow-up questions, then paste the JSON reply into Travel Pages. You can fix any errors before saving."],
  ["Can I change the order of my stops?", "Yes. Drag a stop by its handle to reorder it or move it to another day. With a keyboard, focus the handle, press Space, use the arrow keys, then press Enter to drop."],
  ["Where is my trip saved?", "Your edits save automatically at the trip’s web address. Wait for Saved before closing the page. Anyone with the link can edit the itinerary and read both Trip chat and Travelbot messages. Share it only with your group."],
];

function Postcards() {
  return (
    <div className={styles.spread}>
      <div className={styles.prints}>
        {prints.map(({ image, caption, day }) => (
          <Link
            key={caption}
            className={styles.print}
            href={"/example#day-" + day}
            aria-label={caption + ", view day " + day + " of the Kyoto itinerary"}
          >
            <Image alt="" src={image} loading="eager" sizes="(max-width: 650px) 40vw, (max-width: 1200px) 24vw, 300px" />
            <span>{caption}</span>
          </Link>
        ))}
      </div>
      <Postmark className={styles.stamp} />
    </div>
  );
}

export default function Home() {
  return (
    <>
      <a href="#main" className="skip">Skip to content</a>
      <header className={styles.header}>
        <div className={styles.bar}>
          <Wordmark />
          <nav className={styles.links} aria-label="Main">
            <a href="#how">How it works</a>
            <a href="#faq">FAQ</a>
            <Link href="/example" className={styles.exampleLink}>Example trip <ArrowUpRight size={16} /></Link>
          </nav>
        </div>
      </header>
      <main id="main">
        <section className={styles.hero} aria-labelledby="headline">
          <div className={styles.pitch}>
            <h1 id="headline">Your trip, <em>day by day.</em></h1>
            <p>Plan with Travelbot or bring your own itinerary.{" "}
              <span>Keep every stop, time, and note on one page.</span></p>
            <TripActions />
          </div>
          <Postcards />
          <Link className={styles.explore} href="/example">
            Explore Kyoto <ArrowUpRight size={17} />
          </Link>
        </section>
        <section id="how" className={styles.how}>
          <div className={styles.howBody}>
            <div className={styles.guide}>
              <h2>How it <em>works.</em></h2>
              <ol>
                <li><h3>Start with a trip.</h3><p>Tell Travelbot what you have in mind, start with blank days, or bring in a plan from another AI chat.</p></li>
                <li><h3>Make each day yours.</h3><p>Add places, move a stop to tomorrow, or tuck a note under a reservation.</p></li>
                <li><h3>Plan together.</h3><p>Share one link with your group. Chat, move stops and see each other’s edits as you go.</p></li>
              </ol>
            </div>
            <DayPreview />
          </div>
        </section>
        <section id="faq" className={styles.faq}>
          <h2>Good to <em>know.</em></h2>
          <div>
            {questions.map(([question, answer]) => (
              <details key={question}>
                <summary>{question}<Plus size={21} /></summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <footer className={styles.footer}>
        <Wordmark />
        <a href="#main">Back to top <ArrowDown size={16} /></a>
      </footer>
    </>
  );
}
