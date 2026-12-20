"use client";

import Image from "next/image";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { ticketPage } from "@/lib/booking";
import styles from "./ticket.module.css";

type Props = { file: File; onClose: (image?: string) => void };

export function TicketPreview({ file, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ image: string; total: number }>();
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    const request = new AbortController();
    const timeout = setTimeout(() => {
      request.abort();
      setError("This PDF is taking too long to open. Try a screenshot of the flight details.");
    }, 20_000);
    ticketPage(file, page, request.signal).then(value => {
      if (!request.signal.aborted) setResult(value);
    }, cause => {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t read this PDF.");
    }).finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      request.abort();
    };
  }, [file, page]);

  function show(number: number) {
    setResult(undefined);
    setPage(number);
  }

  return createPortal(
    <dialog ref={dialog} className={styles.dialog} aria-labelledby="ticket-title"
      onCancel={event => { event.stopPropagation(); onClose(); }}>
      <h2 id="ticket-title">Choose a ticket page</h2>
      <p>When you send, Azure AI gets an image of this page. Hide private codes first.</p>
      <div className={styles.preview}>
        {result ? <Image fill unoptimized loading="eager" src={result.image} alt={"Ticket page " + page} />
          : error ? <p role="alert" className="error">{error}</p> : <p role="status">Preparing page {page}…</p>}
      </div>
      {result && result.total > 1 && <div className={styles.pager}>
        <button className="btn btn-quiet" disabled={page === 1} onClick={() => show(page - 1)}
          aria-label="Previous ticket page"><ChevronLeft size={18} /></button>
        <span role="status">Page {page} of {result.total}</span>
        <button className="btn btn-quiet" disabled={page === result.total} onClick={() => show(page + 1)}
          aria-label="Next ticket page"><ChevronRight size={18} /></button>
      </div>}
      <div className={styles.actions}>
        <button className="btn btn-quiet" onClick={() => onClose()}>Cancel</button>
        <button className="btn btn-primary" disabled={!result} onClick={() => onClose(result?.image)}>Attach page</button>
      </div>
    </dialog>, document.body,
  );
}
