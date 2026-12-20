"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import styles from "./zoom-hint.module.css";

const key = "travel-pages.zoom-hint";
type Props = { days: number; eligible: boolean; zoomed: boolean; onFit: () => void };

function remember() {
  try { localStorage.setItem(key, "seen"); } catch { /* Storage may be disabled. */ }
}

export function ZoomHint({ days, eligible, zoomed, onFit }: Props) {
  const [visible, setVisible] = useState(false);
  const seen = useRef(false);
  const hint = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (seen.current) return;
    if (zoomed) {
      seen.current = true;
      remember();
      return;
    }
    if (!eligible) return;
    const timer = window.setTimeout(() => {
      try { if (localStorage.getItem(key)) return; } catch { /* Keep the hint local to this visit. */ }
      if (document.hidden || document.querySelector("dialog[open], [data-panel-open]")) return;
      seen.current = true;
      remember();
      setVisible(true);
    }, 950);
    return () => window.clearTimeout(timer);
  }, [eligible, zoomed]);

  useEffect(() => {
    if (!visible) return;
    const dismiss = () => setVisible(false);
    const outside = (event: Event) => {
      if (!hint.current?.contains(event.target as Node)) dismiss();
    };
    const element = hint.current;
    const expire = () => {
      if (!element?.matches(":focus-within, :hover")) dismiss();
    };
    const timer = window.setTimeout(() => {
      expire();
      element?.addEventListener("pointerleave", expire);
      element?.addEventListener("focusout", expire);
    }, 10000);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("wheel", dismiss, { passive: true });
    return () => {
      window.clearTimeout(timer);
      element?.removeEventListener("pointerleave", expire);
      element?.removeEventListener("focusout", expire);
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("wheel", dismiss);
    };
  }, [visible]);

  if (!visible || zoomed || !eligible) return null;
  return (
    <div className={styles.hint} ref={hint} data-zoom-hint=""
      onKeyDown={event => { if (event.key === "Escape") setVisible(false); }}>
      <button type="button" className={styles.tryIt} onClick={() => { setVisible(false); onFit(); }}>
        <svg aria-hidden="true" width="44" height="44" viewBox="0 0 44 44" fill="none">
          <g className={styles.columns} fill="currentColor">
            {[10, 19, 28].map(x => <rect key={x} x={x} y="14" width="6" height="16" rx="1.8" />)}
          </g>
          <g className={styles.fingers} stroke="#ffbc8f" strokeWidth="1.6" fill="#322d29">
            <circle cx="36" cy="8" r="5" />
            <circle cx="8" cy="36" r="5" />
          </g>
        </svg>
        <span><strong>See all {days} days</strong>Pinch to zoom out or <span className={styles.click}>click</span><span className={styles.tap}>tap</span> here</span>
      </button>
      <button type="button" className={styles.close} aria-label="Dismiss zoom tip" onClick={() => setVisible(false)}>
        <X size={16} />
      </button>
    </div>
  );
}
