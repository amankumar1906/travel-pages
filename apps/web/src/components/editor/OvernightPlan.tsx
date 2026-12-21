import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BedDouble, ChevronDown, Moon, Pencil, Plus, Route, Trash2, X } from "lucide-react";
import {
  countDays, formatDay, LIMITS, sameOvernight, TRAVEL_MODES, type Overnight, type TravelMode,
} from "@itinerary/schema";
import type { DayDoc } from "@itinerary/shared/editor";
import { LocationField } from "./LocationField";
import modal from "./stop-dialog.module.css";
import styles from "./overnight.module.css";

type Props = {
  days: DayDoc[];
  index: number;
  highlight?: string;
  onSave: (plan?: Overnight, through?: number) => void;
};

export function OvernightPlan({ days, index, highlight, onSave }: Props) {
  const [open, setOpen] = useState(false);
  const plan = days[index].overnight;
  const id = "overnight-" + index;
  const summary = plan?.kind === "stay" ? plan.name : plan ? "Overnight " + plan.mode : "";
  const action = plan ? "Edit overnight" : "Add stay or overnight travel";
  return (
    <>
      <button
        id={id} data-overnight="" data-planned={plan?.kind} data-changed={highlight === id || undefined}
        className={styles.row} type="button" aria-haspopup="dialog"
        aria-label={action + " after Day " + (index + 1) + (summary ? ", " + summary : "")}
        title={plan ? undefined : "Optional · Add a stay or overnight travel"}
        onClick={event => {
          event.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        }}
      >
        <Moon size={16} aria-hidden="true" />
        <span>{summary || "Add stay"}</span>
        {plan ? <Pencil size={14} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
      </button>
      {open && <NightDialog days={days} index={index} onSave={onSave} onClose={() => setOpen(false)} />}
    </>
  );
}

// A missing date or another booking ends the range. Editing a repeated stay
// can update the matching nights together, but defaults to this night alone.
function checkouts(days: DayDoc[], index: number) {
  const dates: string[] = [];
  const first = days[index].overnight;
  for (let i = index; i < days.length - 1; i++) {
    const { date, overnight } = days[i];
    if (countDays(date, days[i + 1].date) !== 2) break;
    if (i > index && overnight && (first?.kind !== "stay" || !sameOvernight(first, overnight))) break;
    dates.push(days[i + 1].date);
  }
  return dates;
}

function ModeField({ name, label, value }: {
  name: "arrival" | "departure" | "mode";
  label: string;
  value?: TravelMode;
}) {
  return (
    <label className="field">
      <span className="label">{label}</span>
      <span className={styles.select}>
        <select name={name} className="input" defaultValue={value ?? ""}>
          {name !== "mode" && <option value="">Auto</option>}
          {TRAVEL_MODES.map(mode => (
            <option key={mode} value={mode}>{mode[0].toUpperCase() + mode.slice(1)}</option>
          ))}
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </span>
    </label>
  );
}

function NightDialog({ days, index, onSave, onClose }: Props & { onClose: () => void }) {
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const name = useRef<HTMLInputElement>(null);
  const { overnight: plan, date } = days[index];
  const stay = plan?.kind === "stay" ? plan : undefined;
  const previous = days[index - 1];
  const lastStay = !plan && previous?.overnight?.kind === "stay" && countDays(previous.date, date) === 2
    ? previous.overnight : undefined;
  const dates = checkouts(days, index);
  const [address, setAddress] = useState(stay?.address ?? "");
  const [pin, setPin] = useState(stay?.pin);
  const [kind, setKind] = useState<Overnight["kind"]>(plan?.kind ?? "stay");
  const [error, setError] = useState(false);

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector<HTMLElement>("input[type=radio]:checked")?.focus({ preventScroll: true });
    return () => node.close();
  }, []);

  function submit(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    let next: Overnight;
    let through = index;
    if (kind === "stay") {
      const place = name.current!.value.trim();
      if (!place) {
        setError(true);
        name.current?.focus();
        return;
      }
      const arrival = form.get("arrival") as TravelMode | "";
      const departure = form.get("departure") as TravelMode | "";
      next = {
        kind, name: place, ...(address.trim() && { address: address.trim() }), ...(pin && { pin }),
        ...(arrival && { arrival }), ...(departure && { departure }),
      };
      through += Number(form.get("nights") ?? 1) - 1;
    } else {
      next = { kind, mode: form.get("mode") as TravelMode };
    }
    if (days.slice(index, through + 1).some(day => !sameOvernight(next, day.overnight))) {
      onSave(next, through);
    }
    onClose();
  }

  return createPortal(
    <dialog ref={dialog} className={modal.dialog} data-form="" data-editing={"day-" + index}
      aria-labelledby={uid + "-title"} aria-describedby={uid + "-date"}
      onCancel={event => { event.preventDefault(); onClose(); }}
      onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <form className={modal.form} onSubmit={submit} noValidate>
        <div className={modal.header}>
          <h2 id={uid + "-title"}>Night {index + 1}</h2>
          <span id={uid + "-date"}>{formatDay(date)}</span>
          <button type="button" className={modal.close} aria-label="Close" onClick={onClose}>
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        <div className={styles.choice} role="radiogroup" aria-label="Overnight plan">
          <label>
            <input type="radio" name="kind" value="stay"
              checked={kind === "stay"} onChange={() => setKind("stay")} />
            <BedDouble size={17} aria-hidden="true" />Stay
          </label>
          <label>
            <input type="radio" name="kind" value="transit"
              checked={kind === "transit"} onChange={() => setKind("transit")} />
            <Route size={17} aria-hidden="true" />Overnight travel
          </label>
        </div>

        <fieldset className={styles.fields} hidden={kind !== "stay"} disabled={kind !== "stay"}>
          <div className="field">
            <div className={styles.place}>
              <label className="label" htmlFor={uid + "-name"}>Place to stay</label>
              {lastStay && <button type="button" title={lastStay.name} onClick={() => {
                // Reuse the place only. The trip there and back may be different.
                name.current!.value = lastStay.name;
                setAddress(lastStay.address ?? "");
                setPin(lastStay.pin);
                setError(false);
                name.current!.focus();
              }}>Same as last night</button>}
            </div>
            <input ref={name} id={uid + "-name"} name="name" className="input" autoComplete="off"
              maxLength={LIMITS.name} defaultValue={stay?.name} required placeholder="Hotel, rental or host"
              aria-invalid={error || undefined} aria-describedby={error ? uid + "-error" : undefined}
              onChange={() => {
                setError(false);
                if (pin?.source === "auto") setPin(undefined);
              }} />
            {error && <p className="error" role="alert" id={uid + "-error"}>Enter a place to stay.</p>}
          </div>
          <LocationField name={name} address={address} pin={pin}
            onName={value => {
              if (name.current) name.current.value = value.slice(0, LIMITS.name);
              setError(false);
            }}
            onChange={(text, next) => { setAddress(text); setPin(next); }} />
          {dates.length > 1 && (
            <label className="field">
              <span className="label">Length of stay</span>
              <span className={styles.select}>
                <select className="input" name="nights" defaultValue="1">
                  {dates.map((checkout, i) => (
                    <option key={checkout} value={i + 1}>
                      {i === 0 ? "1 night" : (i + 1) + " nights"} · Until {formatDay(checkout)}
                    </option>
                  ))}
                </select>
                <ChevronDown size={16} aria-hidden="true" />
              </span>
            </label>
          )}
          <div className={styles.modes}>
            <ModeField name="arrival" label="Getting there" value={stay?.arrival} />
            <ModeField name="departure" label="Next morning" value={stay?.departure} />
          </div>
        </fieldset>
        <fieldset className={styles.fields} hidden={kind !== "transit"} disabled={kind !== "transit"}>
          <ModeField name="mode" label="Travel mode" value={plan?.kind === "transit" ? plan.mode : "train"} />
        </fieldset>
        <div className={modal.actions}>
          {plan && (
            <button type="button" className={"btn " + modal.remove} aria-label="Remove overnight"
              onClick={() => { onSave(); onClose(); }}>
              <Trash2 size={16} aria-hidden="true" /><span>Remove</span>
            </button>
          )}
          <button type="button" className="btn btn-quiet" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn btn-primary">Save</button>
        </div>
      </form>
    </dialog>,
    document.body,
  );
}
