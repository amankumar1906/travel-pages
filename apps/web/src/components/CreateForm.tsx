"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import {
  buildTrip,
  countDays,
  formatRange,
  isIsoDate,
  MAX_DAYS,
  pluralDays,
} from "@itinerary/schema";
import { ApiError, createTrip } from "@/lib/api";
import { useHydrated } from "@/lib/useHydrated";
import styles from "./forms.module.css";

type Field = "title" | "start" | "end";
type Errors = Partial<Record<Field, string>>;

function validate(title: string, start: string, end: string): Errors {
  const errors: Errors = {};
  if (!title.trim()) errors.title = "Give the trip a title.";
  if (!start) errors.start = "Pick a start date.";
  else if (!isIsoDate(start)) errors.start = "Enter a valid start date.";
  if (!end) errors.end = "Pick an end date.";
  else if (!isIsoDate(end)) errors.end = "Enter a valid end date.";

  if (!errors.start && !errors.end) {
    const days = countDays(start, end) ?? 0;
    if (days < 1) errors.end = "The end date is before the start date.";
    else if (days > MAX_DAYS) {
      errors.end = `That is ${days} days. Keep trips to ${MAX_DAYS} days or fewer.`;
    }
  }
  return errors;
}

export function CreateForm({ onCreated }: { onCreated: () => void }) {
  const uid = useId();
  const hydrated = useHydrated();
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [errors, setErrors] = useState<Errors>({});
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const startRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLInputElement>(null);

  const days = start && end ? countDays(start, end) : null;
  const summary =
    days !== null && days >= 1 && days <= MAX_DAYS
      ? `${pluralDays(days)} · ${formatRange(start, end)}`
      : null;

  function clear(field: Field) {
    setErrors((current) => {
      if (!current[field]) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }

  async function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const found = validate(title, start, end);
    setErrors(found);
    const firstInvalid = (["title", "start", "end"] as const).find(
      (field) => found[field],
    );
    if (firstInvalid) {
      const inputs = { title: titleRef, start: startRef, end: endRef };
      inputs[firstInvalid].current?.focus();
      return;
    }

    setPending(true);
    setFailure(null);
    try {
      const stored = await createTrip(buildTrip(title, start, end));
      // This page stays mounted while hidden, so leave a clean form behind.
      setTitle("");
      setStart("");
      setEnd("");
      onCreated();
      router.push(`/i/${stored.id}`);
    } catch (error) {
      setFailure(error instanceof ApiError ? error.message : "Something went wrong.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className={styles.panel} aria-labelledby={`${uid}-heading`}>
      <h2 id={`${uid}-heading`} className={styles.heading}>
        Create itinerary
      </h2>
      <form className={styles.form} onSubmit={handleSubmit} noValidate>
        <div className="field">
          <label className="label" htmlFor={`${uid}-title`}>
            Trip title
          </label>
          <input
            ref={titleRef}
            id={`${uid}-title`}
            className="input"
            type="text"
            name="title"
            placeholder="A weekend in Lisbon"
            autoComplete="off"
            maxLength={120}
            required
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
              clear("title");
            }}
            aria-invalid={errors.title ? true : undefined}
            aria-describedby={errors.title ? `${uid}-title-error` : undefined}
          />
          {errors.title && (
            <p id={`${uid}-title-error`} className="error">
              {errors.title}
            </p>
          )}
        </div>

        <div className={styles.dates}>
          <div className="field">
            <label className="label" htmlFor={`${uid}-start`}>
              Start date
            </label>
            <input
              ref={startRef}
              id={`${uid}-start`}
              className="input"
              type="date"
              name="start"
              max="9999-12-31"
              required
              value={start}
              onChange={(event) => {
                setStart(event.target.value);
                clear("start");
                clear("end");
              }}
              aria-invalid={errors.start ? true : undefined}
              aria-describedby={errors.start ? `${uid}-start-error` : undefined}
            />
            {errors.start && (
              <p id={`${uid}-start-error`} className="error">
                {errors.start}
              </p>
            )}
          </div>
          <div className="field">
            <label className="label" htmlFor={`${uid}-end`}>
              End date
            </label>
            <input
              ref={endRef}
              id={`${uid}-end`}
              className="input"
              type="date"
              name="end"
              min={isIsoDate(start) ? start : undefined}
              max="9999-12-31"
              required
              value={end}
              onChange={(event) => {
                setEnd(event.target.value);
                clear("end");
              }}
              aria-invalid={errors.end ? true : undefined}
              aria-describedby={errors.end ? `${uid}-end-error` : undefined}
            />
            {errors.end && (
              <p id={`${uid}-end-error`} className="error">
                {errors.end}
              </p>
            )}
          </div>
        </div>

        <p className="hint" aria-live="polite">
          {summary ?? "Choose your dates to start a page for each day."}
        </p>

        <div className={styles.actions}>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!hydrated || pending}
          >
            {pending ? "Creating…" : "Create itinerary"}
          </button>
          {failure && (
            <p className="error" role="alert">
              Could not create the itinerary. {failure}
            </p>
          )}
        </div>
      </form>
    </section>
  );
}
