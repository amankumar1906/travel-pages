"use client";

import { useState } from "react";
import { Download, LoaderCircle, X } from "lucide-react";
import { type Doc, toTrip } from "@/lib/editor";
import styles from "./export-pdf.module.css";

type Props = {
  doc: Doc;
  busy?: boolean;
};

export function ExportPdf({ doc, busy }: Props) {
  const [exporting, setExporting] = useState(false);
  const [failed, setFailed] = useState(false);
  async function download() {
    setExporting(true);
    setFailed(false);
    try {
      const { exportPdf } = await import("@/lib/export-pdf");
      await exportPdf(toTrip(doc));
    } catch {
      setFailed(true);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className={styles.export}>
      <button type="button" className={styles.button} disabled={busy || exporting} aria-busy={exporting}
        onClick={download} aria-label="Export PDF" title="Export PDF">
        {exporting ? <LoaderCircle size={17} className={styles.spin} /> : <Download size={17} />}
        <span>{exporting ? "Exporting…" : "Export PDF"}</span>
      </button>
      {failed && <div className={styles.failure} role="alert">
        Couldn’t export the PDF. Please try again. <button className={styles.close} aria-label="Dismiss export error" onClick={() => setFailed(false)}><X size={14} /></button>
      </div>}
    </div>
  );
}
