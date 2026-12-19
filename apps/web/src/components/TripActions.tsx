"use client";

import { ArrowLeft, ArrowRight, FolderOpen, NotebookPen, Plus, X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useHydrated } from "@/lib/useHydrated";
import { CreateForm } from "./CreateForm";
import { OpenForm } from "./OpenForm";
import { PlanTrip } from "./PlanTrip";
import { AirMail, BotMark } from "./TravelbotArt";
import styles from "./forms.module.css";
import planning from "./planning.module.css";

type Screen = "choose" | "plan" | "blank";

function CreationChoices({ select }: { select: (screen: Screen) => void }) {
  return (
    <section className={planning.choices}>
      <AirMail className={planning.mail} />
      <h2>Create <em>itinerary</em></h2>
      <button type="button" aria-label="Plan with Travelbot" data-choice="plan" onClick={() => select("plan")}>
        <BotMark className={planning.mark} />
        <span><strong>Plan with Travelbot</strong>Describe your trip and get a day-by-day plan.</span>
        <ArrowRight size={18} />
      </button>
      <button type="button" aria-label="Start from scratch" data-choice="blank" onClick={() => select("blank")}>
        <span className={planning.manual}><NotebookPen size={21} /></span>
        <span><strong>Start from scratch</strong>Pick your dates and add the stops yourself.</span>
        <ArrowRight size={18} />
      </button>
    </section>
  );
}

function Launcher({ create }: { create: boolean }) {
  const hydrated = useHydrated();
  const dialog = useRef<HTMLDialogElement>(null);
  const [screen, setScreen] = useState<Screen>("choose");
  const [building, setBuilding] = useState(false);
  const choice = useRef<Screen>("plan");
  const label = create ? "Create itinerary" : "Open itinerary";
  const close = () => dialog.current?.close();

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!create || !element?.open) return;
    element.scrollTop = 0;
    if (screen === "choose") {
      element.querySelector<HTMLButtonElement>(`[data-choice="${choice.current}"]`)?.focus();
    } else {
      choice.current = screen;
      element.querySelector<HTMLElement>('input[name="title"], textarea')?.focus({ preventScroll: true });
    }
  }, [create, screen]);

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        className={create ? "btn btn-primary" : "btn btn-quiet"}
        disabled={!hydrated}
        onClick={() => {
          dialog.current?.showModal();
          dialog.current?.querySelector<HTMLElement>('[data-choice="plan"], textarea[name="json"]')?.focus();
        }}
      >
        {create ? <Plus size={19} /> : <FolderOpen size={19} />}
        {label}
      </button>
      {hydrated && createPortal(
        <dialog
          className={styles.dialog}
          data-screen={create ? screen : undefined}
          aria-label={label}
          ref={dialog}
          onCancel={event => { if (building) event.preventDefault(); }}
          onClose={() => setScreen("choose")}
          onClick={(e) => {
            if (!building && e.target === e.currentTarget) close();
          }}
        >
          {create && screen !== "choose" && (
            <button type="button" className={planning.back} aria-label="Back" onClick={() => setScreen("choose")} disabled={building}>
              <ArrowLeft size={20} />
            </button>
          )}
          <button type="button" className={styles.close} aria-label="Close" onClick={close} disabled={building}>
            <X size={21} />
          </button>
          {!create ? <OpenForm onCreated={close} />
            : screen === "choose" ? <CreationChoices select={setScreen} />
            : screen === "blank" ? <div className={planning.blank}><CreateForm onCreated={close} /></div>
            : <PlanTrip onCreated={close} building={building} setBuilding={setBuilding} />}
        </dialog>, document.body,
      )}
    </>
  );
}

export function TripActions() {
  return <div className={styles.launchers}><Launcher create /><Launcher create={false} /></div>;
}
