"use client";

import { useState } from "react";
import { Download, LoaderCircle, X } from "lucide-react";
import { type Doc, toTrip } from "@/lib/editor";
import styles from "./tools.module.css";

type Props = {
  doc: Doc;
  busy?: boolean;
  children: React.ReactNode;
};

export function EditorTools(props: Props) {
  const [exporting, setExporting] = useState(false);
  const [failed, setFailed] = useState(false);
  async function download() {
    setExporting(true);
    setFailed(false);
    try {
      const { exportPdf } = await import("@/lib/export-pdf");
      await exportPdf(toTrip(props.doc));
    } catch {
      setFailed(true);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className={styles.tools}>
      <div className={styles.buttons}>
        <button type="button" disabled={props.busy || exporting} aria-busy={exporting}
          onClick={download} aria-label="Export PDF" title="Export PDF">
          {exporting ? <LoaderCircle size={17} className={styles.spin} /> : <Download size={17} />}
          <span>{exporting ? "Exporting…" : "Export PDF"}</span>
        </button>
      </div>
      {props.children}
      {failed && <div className={styles.failure} role="alert">
        Couldn’t export the PDF. Please try again. <button className={styles.close} aria-label="Dismiss export error" onClick={() => setFailed(false)}><X size={14} /></button>
      </div>}
    </div>
  );
}
