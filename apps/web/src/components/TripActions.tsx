"use client";

import { FolderOpen, Plus, X } from "lucide-react";
import { useRef } from "react";
import { useHydrated } from "@/lib/useHydrated";
import { CreateForm } from "./CreateForm";
import { OpenForm } from "./OpenForm";
import styles from "./forms.module.css";

function Launcher({ create }: { create: boolean }) {
  const hydrated = useHydrated();
  const dialog = useRef<HTMLDialogElement>(null);
  const label = create ? "Create itinerary" : "Open itinerary";
  const close = () => dialog.current?.close();

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className={create ? "btn btn-primary" : "btn btn-quiet"}
        disabled={!hydrated}
        onClick={() => {
          dialog.current?.showModal();
          dialog.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
            'input[name="title"], textarea[name="json"]',
          )?.focus();
        }}
      >
        {create ? <Plus size={19} /> : <FolderOpen size={19} />}
        {label}
      </button>
      <dialog
        className={styles.dialog}
        aria-label={label}
        ref={dialog}
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
      >
        <button type="button" className={styles.close} aria-label="Close" onClick={close}>
          <X size={21} />
        </button>
        {create ? <CreateForm onCreated={close} /> : <OpenForm onCreated={close} />}
      </dialog>
    </>
  );
}

export function TripActions() {
  return <div className={styles.launchers}><Launcher create /><Launcher create={false} /></div>;
}
