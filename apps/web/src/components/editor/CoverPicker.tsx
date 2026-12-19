"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { Check, Upload, X } from "lucide-react";
import { isDayCover, LIMITS } from "@itinerary/schema";
import { DayPhoto, names } from "./DayPhoto";
import styles from "./picker.module.css";

// Store a small, flattened banner with the day. Never send the original file.
async function makeBanner(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 15_000_000) {
    throw new Error("Choose a JPEG, PNG or WebP photo up to 15 MB.");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const width = Math.min(bitmap.width, bitmap.height * 2.4);
    const height = width / 2.4;
    const canvas = document.createElement("canvas");
    for (const size of [1440, 1080, 800, 540]) {
      canvas.width = Math.min(width, size);
      canvas.height = canvas.width / 2.4;
      const ctx = canvas.getContext("2d", { alpha: false });
      if (!ctx) break;
      ctx.drawImage(bitmap, (bitmap.width - width) / 2, (bitmap.height - height) / 2,
        width, height, 0, 0, canvas.width, canvas.height);
      let data = canvas.toDataURL("image/webp", 0.8);
      if (data.startsWith("data:image/png")) data = canvas.toDataURL("image/jpeg", 0.78);
      if (data.length <= LIMITS.cover && isDayCover(data)) return data;
    }
  } finally {
    bitmap.close();
  }
  throw new Error("Try a smaller photo or pick one from the gallery.");
}

type Props = {
  index: number;
  selected: string;
  onClose: () => void;
  onSelect: (value?: string) => void;
};

export function CoverPicker({ index, selected, onClose, onSelect }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  async function upload(image: File) {
    setWorking(true);
    setError("");
    try {
      const banner = await makeBanner(image);
      if (dialog.current?.open) onSelect(banner);
    } catch (err) {
      setError(err instanceof Error && !(err instanceof DOMException)
        ? err.message : "We couldn’t open that photo. Try another one.");
    } finally {
      setWorking(false);
    }
  }

  return (
    <dialog ref={dialog} className={styles.picker} aria-labelledby="picker-title"
      onCancel={onClose} onClick={(event) => { if (event.target === dialog.current) onClose(); }}>
      <div className={styles.inner}>
        <div className={styles.head}>
          <h2 id="picker-title">Day {index + 1} cover</h2>
          <button className={styles.close} aria-label="Close" onClick={onClose}><X size={21}/></button>
        </div>
        <button className={"btn btn-quiet " + styles.upload} onClick={() => file.current?.click()} disabled={working}>
          <Upload size={17} /> {working ? "Preparing photo…" : "Upload photo"}
        </button>
        <input ref={file} type="file" aria-label="Upload photo" hidden accept="image/jpeg,image/png,image/webp"
          onChange={(event) => {
            const image = event.target.files?.[0];
            event.target.value = "";
            if (image) void upload(image);
          }}/>
        <p className="hint">JPEG, PNG or WebP up to 15 MB. Anyone with your trip link can see the photo.</p>
        {error && <p role="alert" className="error">{error}</p>}
        <div className={styles.gallery}>
          {Object.entries(names).map(([id, label]) => (
            <button key={id} aria-label={label} title={label} aria-pressed={selected === id}
              onClick={() => onSelect(id)} disabled={working}>
              <DayPhoto cover={id} sizes="140px" />
              {selected === id && <Check size={22} strokeWidth={3} />}
            </button>
          ))}
        </div>
        <div className={styles.bottom}>
          <button disabled={working} onClick={() => onSelect()}>Use default</button>
          <button disabled={working} onClick={() => onSelect("plain")}>Remove photo</button>
        </div>
      </div>
    </dialog>
  );
}
