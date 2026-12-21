import { Link } from "react-router";
import styles from "./Wordmark.module.css";

export function Wordmark() {
  return (
    <Link to="/" className={styles.wordmark}>
      <svg viewBox="0 0 38 34" width="33" height="30" fill="currentColor" aria-hidden="true">
        <path d="M1 7.3a1 1 0 0 1 .61-.92L11.25 2v25.3l-8.84 4.02A1 1 0 0 1 1 30.4zM13.85 2l10.3 4.7V32l-10.3-4.7zM26.75 6.7l8.84-4.02A1 1 0 0 1 37 3.6v23.1a1 1 0 0 1-.61.92L26.75 32z"/>
      </svg>
      Travel Pages
    </Link>
  );
}
