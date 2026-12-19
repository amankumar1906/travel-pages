"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy } from "lucide-react";
import { createTrip } from "@/lib/api";
import { kyoto } from "@/lib/kyoto";
import { TripEditor } from "@/components/editor/TripEditor";
import styles from "@/components/editor/editor.module.css";

export function KyotoExample() {
  const router = useRouter();
  const [trip, setTrip] = useState(kyoto);
  const [busy, startTransition] = useTransition();
  const [error, setError] = useState(false);

  function copy() {
    setError(false);
    startTransition(async () => {
      try {
        const saved = await createTrip(trip);
        router.push("/i/" + saved.id);
      } catch {
        setError(true);
      }
    });
  }

  return (
    <TripEditor
      initialTrip={kyoto}
      onChange={setTrip}
      busy={busy}
      status={
        <div className={styles.actions}>
          <span className={styles.example}>Example trip</span>
          <button className="btn btn-primary" disabled={busy} onClick={copy}>
            <Copy size={16} /> {busy ? "Saving…" : "Save a copy"}
          </button>
        </div>
      }
      notice={error && (
        <p className={styles.failure} role="alert">
          Couldn’t save your copy. Your changes are still here. Try again.
        </p>
      )}
    />
  );
}
