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
  ["How do I bring in a plan from ChatGPT or Claude?", "Select Open itinerary, then Copy format. Paste that format into your chat and ask your assistant to return your trip as matching JSON. Paste its answer back into Travel Pages. You can fix any errors before saving."],
  ["Can I change the order of my stops?", "Yes. Open a stop and use Up or Down, or move it to a different day. A stop can have a time, but you can also leave it open."],
  ["Where is my trip saved?", "Your edits save automatically at the trip’s web address. Wait for Saved before closing the page. Keep your link private because anyone with it can edit that trip."],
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
            <p>Create an itinerary or bring one from ChatGPT or Claude.{" "}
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
                <li><h3>Start with a trip.</h3><p>Pick your dates for a blank itinerary, or paste a plan in JSON using our template.</p></li>
                <li><h3>Make each day yours.</h3><p>Add places, move a stop to tomorrow, or tuck a note under a reservation.</p></li>
                <li><h3>Take it with you.</h3><p>Your edits save as you go. Bookmark your personal link and open it on your phone.</p></li>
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
