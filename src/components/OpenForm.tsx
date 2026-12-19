"use client";

import { useId, useRef, useState } from "react";
import { useHydrated } from "@/lib/useHydrated";
import styles from "./forms.module.css";

const PLACEHOLDER = `{"title":"Lisbon","days":[{"date":"2027-05-15","activities":[{"name":"Lunch","time":"13:00"}]}]}`;

function describeJsonError(error: unknown): string {
  const detail = error instanceof Error ? error.message : "";
  return detail
    ? `This is not valid JSON. ${detail}.`
    : "This is not valid JSON.";
}

export function OpenForm() {
  const uid = useId();
  const hydrated = useHydrated();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  function fail(message: string) {
    setReady(null);
    setError(message);
    inputRef.current?.focus();
  }

  function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!text.trim()) {
      fail("Paste the itinerary JSON first.");
      return;
    }
    try {
      JSON.parse(text);
    } catch (caught) {
      fail(describeJsonError(caught));
      return;
    }
    setError(null);
    setReady("Ready: the JSON parses.");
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
              setReady(null);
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
            disabled={!hydrated}
          >
            Open itinerary
          </button>
          {ready && (
            <p role="status" className={styles.status}>
              {ready}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}
