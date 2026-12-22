import { useCapturePreference } from "@/lib/useCapturePreference";
import styles from "./tools.module.css";

export function CaptureNotice() {
  const { state, saving, refresh } = useCapturePreference("/api/plan/capture");
  if (state === "unavailable") return null;
  const on = state === "on";
  return <span className={styles.captureNotice} aria-live="polite">
    {state === "off" ? "AI logging is off in this browser." :
      "Staff can review redacted AI requests and replies for 24 hours."}{" "}
    {state === "loading" ? "Checking AI logging…" : state === "error" ? <>
      Couldn’t confirm AI logging. <button type="button" onClick={() => void refresh()}>Check again</button>
    </> : <button type="button" disabled={saving} onClick={() => void refresh(!on)}
      aria-label={on ? "Turn off logging in this browser" : undefined}>
      {saving ? "Saving…" : on ? "Turn off logging" : "Turn on logging"}
    </button>}
  </span>;
}
