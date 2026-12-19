"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { parseTripJson, TRIP_FORMAT, type TripIssue } from "@itinerary/schema";
import { ApiError, createTrip } from "@/lib/api";
import { useHydrated } from "@/lib/useHydrated";
import styles from "./forms.module.css";

const PLACEHOLDER = `{"title":"Lisbon","days":[{"date":"2027-05-15","activities":[{"name":"Lunch","time":"13:00"}]}]}`;

/** Long lists stop here. Fixing the first few usually clears the rest. */
const MAX_ISSUES_SHOWN = 8;

type Problem = {
  summary: string;
  /** Field-level problems, each with the path of its field. */
  issues: TripIssue[];
};

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Permission denied or unsupported: fall through to the older way.
  }
  // Plain-http pages and older browsers copy through a temporary field.
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("readonly", "");
  field.style.position = "fixed";
  field.style.opacity = "0";
  document.body.append(field);
  field.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  field.remove();
  return copied;
}

export function OpenForm({ onCreated }: { onCreated: () => void }) {
  const uid = useId();
  const hydrated = useHydrated();
  const router = useRouter();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "blocked">("idle");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (copyTimer.current) clearTimeout(copyTimer.current);
    },
    [],
  );

  async function handleCopy() {
    const copied = await copyText(TRIP_FORMAT);
    setCopyState(copied ? "copied" : "blocked");
    if (copyTimer.current) clearTimeout(copyTimer.current);
    if (copied) copyTimer.current = setTimeout(() => setCopyState("idle"), 2500);
  }

  /** Show what is wrong and put the cursor where it helps. The text stays. */
  function reject(issues: TripIssue[]) {
    const input = inputRef.current;
    const [first] = issues;
    if (issues.length === 1 && first.path === "") {
      setProblem({ summary: first.message, issues: [] });
      if (input && first.offset !== undefined) {
        input.setSelectionRange(first.offset, Math.min(first.offset + 1, input.value.length));
      }
    } else {
      const count = issues.length === 1 ? "1 problem" : `${issues.length} problems`;
      setProblem({ summary: `${count} in this itinerary. Nothing was saved.`, issues });
    }
    input?.focus();
  }

  async function handleSubmit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const result = parseTripJson(text);
    if (!result.ok) {
      reject(result.issues);
      return;
    }

    setPending(true);
    setProblem(null);
    try {
      const stored = await createTrip(result.trip);
      // This page stays mounted while hidden, so leave a clean form behind.
      setText("");
      onCreated();
      router.push(`/i/${stored.id}`);
    } catch (caught) {
      // The server runs the same schema, so its findings read the same way.
      if (caught instanceof ApiError && caught.issues.length) reject(caught.issues);
      else {
        const reason = caught instanceof ApiError ? caught.message : "Something went wrong.";
        setProblem({ summary: `Could not open the itinerary. ${reason}`, issues: [] });
      }
    } finally {
      setPending(false);
    }
  }

  const hidden = problem ? problem.issues.length - MAX_ISSUES_SHOWN : 0;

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
            <button
              type="button"
              className="btn btn-quiet btn-small"
              disabled={!hydrated}
              onClick={handleCopy}
            >
              {copyState === "copied" ? "Copied" : "Copy format"}
            </button>
          </div>
          <p className="visually-hidden" role="status">
            {copyState === "copied" ? "Format copied to the clipboard." : ""}
          </p>
          {copyState === "blocked" && (
            <div className="field">
              <p className="hint" id={`${uid}-format-hint`}>
                This browser blocked copying. Select the format below instead.
              </p>
              <textarea
                className={`input ${styles.json}`}
                aria-label="Itinerary format"
                aria-describedby={`${uid}-format-hint`}
                rows={8}
                readOnly
                value={TRIP_FORMAT}
                onFocus={(event) => event.currentTarget.select()}
              />
            </div>
          )}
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
              setProblem(null);
            }}
            aria-invalid={problem ? true : undefined}
            aria-describedby={
              problem ? `${uid}-json-problem ${uid}-json-hint` : `${uid}-json-hint`
            }
          />
          {problem && (
            <div id={`${uid}-json-problem`} className={styles.problem} role="alert">
              <p className="error">{problem.summary}</p>
              {problem.issues.length > 0 && (
                <ul className={styles.issues}>
                  {problem.issues.slice(0, MAX_ISSUES_SHOWN).map((issue) => (
                    <li key={`${issue.path}:${issue.message}`}>
                      <code className={styles.issuePath}>{issue.path || "(whole document)"}</code>
                      <span>{issue.message}</span>
                    </li>
                  ))}
                  {hidden > 0 && <li>And {hidden} more.</li>}
                </ul>
              )}
            </div>
          )}
          <p id={`${uid}-json-hint`} className="hint">
            Paste a plan in JSON. Use Copy format to give your AI assistant a template.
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
