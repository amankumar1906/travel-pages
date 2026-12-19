import Link from "next/link";
import styles from "./Wordmark.module.css";

function Mark() {
  return (
    <svg
      className={styles.mark}
      viewBox="0 0 32 32"
      width="26"
      height="26"
      aria-hidden="true"
      focusable="false"
    >
      <rect width="32" height="32" rx="8" className={styles.markBg} />
      <path d="M11 9v14" className={styles.markRail} />
      <circle cx="11" cy="9" r="2.5" className={styles.markDot} />
      <circle cx="11" cy="16" r="2.5" className={styles.markDot} />
      <circle cx="11" cy="23" r="2.5" className={styles.markDot} />
      <path d="M17 9h7M17 16h5M17 23h7" className={styles.markLine} />
    </svg>
  );
}

/** The app name. A heading on the landing page, a link home everywhere else. */
export function Wordmark({ as = "link" }: { as?: "heading" | "link" }) {
  if (as === "heading") {
    return (
      <h1 className={styles.wordmark}>
        <Mark />
        Itinerary Docs
      </h1>
    );
  }
  return (
    <Link href="/" className={styles.wordmark}>
      <Mark />
      Itinerary Docs
    </Link>
  );
}
