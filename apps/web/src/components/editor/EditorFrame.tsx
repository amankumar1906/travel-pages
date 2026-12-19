import { Wordmark } from "@/components/Wordmark";
import styles from "./editor.module.css";

type Props = {
  /** Shown at the right of the top bar, e.g. the save state. */
  status?: React.ReactNode;
  /** Shown under the top bar, e.g. a save failure. */
  notice?: React.ReactNode;
  busy?: boolean;
  children: React.ReactNode;
};

/** The page chrome every editor state shares: top bar, then content. */
export function EditorFrame({ status, notice, children, busy }: Props) {
  return (
    <div className={styles.shell}>
      <a className="skip" href="#plan">Skip to itinerary</a>
      <header className={styles.topbar}>
        <div className={styles.topbarInner}>
          <Wordmark />
          {status}
        </div>
        {notice}
      </header>
      <main id="plan" inert={busy} className={styles.main}>{children}</main>
    </div>
  );
}

/** Placeholder shown while a trip is on its way from the server. */
export function EditorLoading() {
  return (
    <EditorFrame>
      <p className="visually-hidden" role="status">
        Loading itinerary…
      </p>
      <div className={styles.skeleton} aria-hidden="true">
        <div className={styles.skeletonTitle} />
        <div className={styles.skeletonMeta} />
        <div className={styles.skeletonCard} />
        <div className={styles.skeletonCard} />
      </div>
    </EditorFrame>
  );
}
