"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { parseTripJson, type TripIssue } from "@itinerary/schema";
import { ApiError, createTrip } from "@/lib/api";
import { useHydrated } from "@/lib/useHydrated";
import styles from "./forms.module.css";

const PLACEHOLDER = `{"title":"Lisbon","days":[{"date":"2027-05-15","activities":[{"name":"Lunch","time":"13:00"}]}]}`;

export function OpenForm() {
  const uid = useId();
  const hydrated = useHydrated();
  const router = useRouter();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  function showIssues(issues: TripIssue[]) {
    const [first, ...rest] = issues;
    const more = rest.length ? ` And ${rest.length} more.` : "";
    setError(`${first.path ? `${first.path}: ` : ""}${first.message}${more}`);
    inputRef.current?.focus();
  }

  async function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const result = parseTripJson(text);
    if (!result.ok) {
      showIssues(result.issues);
      return;
    }

    setPending(true);
    setError(null);
    try {
      const stored = await createTrip(result.trip);
      // This page stays mounted while hidden, so leave a clean form behind.
      setText("");
      router.push(`/i/${stored.id}`);
    } catch (caught) {
      if (caught instanceof ApiError && caught.issues.length) showIssues(caught.issues);
      else {
        const reason = caught instanceof ApiError ? caught.message : "Something went wrong.";
        setError(`Could not open the itinerary. ${reason}`);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby={`${uid}-heading`}>
      <h2 id={`${uid}-heading`} className={styles.heading}>
        Open itinerary
      </h2>
      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        <div className="field">
          <div className={styles.labelRow}>
            <label className="label" htmlFor={`${uid}-json`}>
              Itinerary JSON
            </label>
          </div>
          <textarea
            ref={inputRef}
            id={`${uid}-json`}
            className={`input ${styles.json}`}
            name="json"
            rows={8}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            placeholder={PLACEHOLDER}
            required
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setError(null);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={
              error ? `${uid}-json-error ${uid}-json-hint` : `${uid}-json-hint`
            }
          />
          {error && (
            <p id={`${uid}-json-error`} className="error" role="alert">
              {error}
            </p>
          )}
          <p id={`${uid}-json-hint`} className="hint">
            Paste the JSON an external agent wrote for this trip.
          </p>
        </div>

        <div className={styles.actions}>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!hydrated || pending}
          >
            {pending ? "Opening…" : "Open itinerary"}
          </button>
        </div>
      </form>
    </section>
  );
}
