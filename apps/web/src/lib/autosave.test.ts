import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Autosaver, type SaveFn } from "./autosave";
import type { Trip } from "@itinerary/schema";

const trip = (title: string): Trip => ({
  title,
  days: [{ date: "2027-05-15", activities: [] }],
});

/** A save function whose calls resolve or reject on demand. */
function controlledSave() {
  const calls: Array<{
    trip: Trip;
    keepalive: boolean;
    resolve: () => void;
    reject: (error: unknown) => void;
  }> = [];
  const save: SaveFn = (sent, options) =>
    new Promise<void>((resolve, reject) => {
      calls.push({ trip: sent, keepalive: options.keepalive, resolve, reject });
    });
  return { save, calls };
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe("Autosaver", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts saved with nothing to send", () => {
    const saver = new Autosaver(controlledSave().save);
    expect(saver.getState()).toEqual({ status: "saved" });
    expect(saver.hasUnsaved).toBe(false);
  });

  it("waits for a pause, then sends only the newest version", async () => {
    const { save, calls } = controlledSave();
    const saver = new Autosaver(save, 800);

    saver.queue(trip("L"));
    saver.queue(trip("Li"));
    await vi.advanceTimersByTimeAsync(700);
    saver.queue(trip("Lisbon"));
    expect(saver.getState()).toEqual({ status: "pending" });
    expect(saver.hasUnsaved).toBe(true);

    await vi.advanceTimersByTimeAsync(799);
    expect(calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].trip.title).toBe("Lisbon");
    expect(saver.getState()).toEqual({ status: "saving" });

    calls[0].resolve();
    await settle();
    expect(saver.getState()).toEqual({ status: "saved" });
    expect(saver.hasUnsaved).toBe(false);
  });

  it("sends edits made during a save in a second save", async () => {
    const { save, calls } = controlledSave();
    const saver = new Autosaver(save, 800);

    saver.queue(trip("first"));
    await vi.advanceTimersByTimeAsync(800);
    saver.queue(trip("second"));
    expect(saver.getState()).toEqual({ status: "saving" });

    calls[0].resolve();
    await settle();
    expect(saver.getState()).toEqual({ status: "pending" });

    await vi.advanceTimersByTimeAsync(800);
    expect(calls).toHaveLength(2);
    expect(calls[1].trip.title).toBe("second");
    calls[1].resolve();
    await settle();
    expect(saver.getState()).toEqual({ status: "saved" });
  });

  it("reports a failure, keeps the trip and retries by itself", async () => {
    const { save, calls } = controlledSave();
    const saver = new Autosaver(save, 800);
    const seen: string[] = [];
    saver.subscribe(() => seen.push(saver.getState().status));

    saver.queue(trip("Lisbon"));
    await vi.advanceTimersByTimeAsync(800);
    calls[0].reject(new Error("Could not reach the server."));
    await settle();

    expect(saver.getState()).toEqual({
      status: "failed",
      message: "Could not reach the server.",
      retrying: false,
      willRetry: true,
    });
    expect(saver.hasUnsaved).toBe(true);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(calls).toHaveLength(2);
    expect(calls[1].trip.title).toBe("Lisbon");
    expect(saver.getState()).toMatchObject({ status: "failed", retrying: true });

    calls[1].resolve();
    await settle();
    expect(saver.getState()).toEqual({ status: "saved" });
    expect(seen).toEqual(["pending", "saving", "failed", "failed", "saved"]);
  });

  it("waits longer between repeated failures", async () => {
    const { save, calls } = controlledSave();
    const saver = new Autosaver(save, 800);

    saver.queue(trip("Lisbon"));
    await vi.advanceTimersByTimeAsync(800);
    calls[0].reject(new Error("down"));
    await settle();
    await vi.advanceTimersByTimeAsync(2_000);
    calls[1].reject(new Error("down"));
    await settle();

    await vi.advanceTimersByTimeAsync(4_999);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(3);
  });

  it("stops after four transient retries with the unsaved edit available for a manual retry", async () => {
    const save = vi.fn().mockRejectedValue(new Error("Offline"));
    const saver = new Autosaver(save);
    saver.queue(trip("Lisbon"));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(save).toHaveBeenCalledTimes(5);
    expect(saver.getState()).toMatchObject({ status: "failed", willRetry: false });
    expect(saver.hasUnsaved).toBe(true);
    save.mockResolvedValue(undefined);
    await saver.flush();
    expect(saver.getState()).toEqual({ status: "saved" });
  });

  it("does not retry a rejected document until it changes", async () => {
    const { save, calls } = controlledSave();
    const saver = new Autosaver(save, 800);
    const rejected = Object.assign(new Error("The itinerary is not valid."), {
      retryable: false,
      issues: [{ path: "days[0].date", message: "Not a date." }],
    });

    saver.queue(trip("Lisbon"));
    await vi.advanceTimersByTimeAsync(800);
    calls[0].reject(rejected);
    await settle();
    expect(saver.getState()).toEqual({
      status: "failed",
      message: "The itinerary is not valid. days[0].date: Not a date.",
      retrying: false,
      willRetry: false,
    });

    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls).toHaveLength(1);

    saver.queue(trip("Lisbon, fixed"));
    expect(saver.getState()).toMatchObject({ status: "failed" });
    await vi.advanceTimersByTimeAsync(800);
    expect(calls).toHaveLength(2);
    calls[1].resolve();
    await settle();
    expect(saver.getState()).toEqual({ status: "saved" });
  });

  it("flushes at once when asked, for example as the page hides", async () => {
    const { save, calls } = controlledSave();
    const saver = new Autosaver(save, 800);

    saver.queue(trip("Lisbon"));
    void saver.flush({ keepalive: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].keepalive).toBe(true);

    calls[0].resolve();
    await settle();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(calls).toHaveLength(1);
    expect(saver.getState()).toEqual({ status: "saved" });
  });

  it("follows an in-flight save immediately when the page hides", async () => {
    const { save, calls } = controlledSave();
    const saver = new Autosaver(save, 800);

    saver.queue(trip("first"));
    await vi.advanceTimersByTimeAsync(800);
    saver.queue(trip("second"));
    void saver.flush({ keepalive: true });
    expect(calls).toHaveLength(1);

    calls[0].resolve();
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ trip: { title: "second" }, keepalive: true });
  });

  it("does nothing on flush when everything is saved", async () => {
    const { save, calls } = controlledSave();
    const saver = new Autosaver(save, 800);
    await saver.flush();
    expect(calls).toHaveLength(0);
    expect(saver.getState()).toEqual({ status: "saved" });
  });
});
