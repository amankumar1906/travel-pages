import { useState, useTransition } from "react";
import { useNavigate } from "react-router";
import { Copy } from "lucide-react";
import type { Thread } from "@itinerary/schema";
import { createTrip, saveReview } from "@/lib/api";
import { kyoto } from "@itinerary/shared/kyoto";
import { TripEditor } from "@/components/editor/TripEditor";
import styles from "@/components/editor/editor.module.css";

export default function KyotoExample() {
  const navigate = useNavigate();
  const [thread, setThread] = useState<Thread>();
  const [trip, setTrip] = useState(kyoto);
  const [busy, startTransition] = useTransition();
  const [error, setError] = useState(false);

  function copy() {
    setError(false);
    startTransition(async () => {
      try {
        const saved = await createTrip(trip);
        if (thread && (thread.reviewed || thread.pending || thread.turns.length || thread.dismissed.length)) {
          await saveReview(saved.id, saved.updatedAt, thread);
        }
        navigate("/i/" + saved.id);
      } catch {
        setError(true);
      }
    });
  }

  return (
    <TripEditor
      initialTrip={kyoto}
      onChange={setTrip}
      onThreadChange={setThread}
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
