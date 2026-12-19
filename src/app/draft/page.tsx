"use client";

import Link from "next/link";
import { useState } from "react";
import { TripEditor } from "@/components/editor/TripEditor";
import { Wordmark } from "@/components/Wordmark";
import { loadDraft, saveDraft } from "@/lib/draft";
import { useHydrated } from "@/lib/useHydrated";
import styles from "@/components/editor/editor.module.css";

function Draft() {
  const [trip] = useState(loadDraft);

  if (!trip) {
    return (
      <div className={styles.shell}>
        <header className={styles.topbar}>
          <div className={styles.topbarInner}>
            <Wordmark />
          </div>
        </header>
        <main className={styles.main}>
          <h1 className={styles.messageTitle}>No itinerary open</h1>
          <p className={styles.messageText}>
            <Link href="/">Create or open an itinerary</Link> to start editing.
          </p>
        </main>
      </div>
    );
  }

  return (
    <TripEditor
      initialTrip={trip}
      onChange={saveDraft}
      status={<span className={styles.status}>Kept in this tab</span>}
    />
  );
}

export default function DraftPage() {
  // The draft lives in sessionStorage, which only the browser can read.
  const hydrated = useHydrated();
  return hydrated ? <Draft /> : null;
}
