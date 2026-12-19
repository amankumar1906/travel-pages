/**
 * Autosave: collects edits, sends the newest version after a short pause in
 * typing, and keeps trying when a save fails.
 */
import type { Trip } from "@itinerary/schema";

export type SaveState =
  | { status: "saved" }
  /** Edits are waiting for the pause before they are sent. */
  | { status: "pending" }
  | { status: "saving" }
  | {
      status: "failed";
      message: string;
      /** An attempt is in flight right now. */
      retrying: boolean;
      /** Another attempt is scheduled without the user doing anything. */
      willRetry: boolean;
    };

export type SaveFn = (trip: Trip, options: { keepalive: boolean }) => Promise<unknown>;

const RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 30_000];

function describe(error: unknown): string {
  if (!(error instanceof Error)) return "Something went wrong while saving.";
  const issues = (error as { issues?: Array<{ path: string; message: string }> }).issues;
  const first = issues?.[0];
  if (!first) return error.message;
  return `${error.message} ${first.path ? `${first.path}: ` : ""}${first.message}`;
}

/** Errors can opt out of automatic retries with `retryable: false`. */
function isRetryable(error: unknown): boolean {
  return (error as { retryable?: boolean } | null)?.retryable !== false;
}

export class Autosaver {
  private waiting: Trip | null = null;
  private saving = false;
  private flushAfterSave = false;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private state: SaveState = { status: "saved" };
  private readonly listeners = new Set<() => void>();
  private readonly save: SaveFn;
  private readonly delayMs: number;

  constructor(save: SaveFn, delayMs = 800) {
    this.save = save;
    this.delayMs = delayMs;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = (): SaveState => this.state;

  /** True while any edit has not reached the server. */
  get hasUnsaved(): boolean {
    return this.waiting !== null || this.saving;
  }

  get pendingTrip() { return this.waiting; }

  /** Only the explicit conflict resolution actions may retire an unsaved draft. */
  discardPending() {
    if (this.saving) return;
    this.cancelTimer();
    this.failures = 0;
    this.waiting = null;
    this.set({ status: "saved" });
  }

  /** Hand over the newest version of the trip. */
  queue = (trip: Trip): void => {
    this.waiting = trip;
    this.failures = 0;
    // A failure stays on screen until a save succeeds.
    if (!this.saving && this.state.status !== "failed") {
      this.set({ status: "pending" });
    }
    this.schedule(this.delayMs);
  };

  /**
   * Send what is waiting now instead of after the pause. `keepalive` asks the
   * browser to finish the request even if the page is closing.
   */
  flush = async (options: { keepalive?: boolean } = {}): Promise<void> => {
    const keepalive = Boolean(options.keepalive);
    if (this.saving) {
      // One save at a time. Remember to follow up as soon as it returns.
      if (keepalive) this.flushAfterSave = true;
      return;
    }
    this.cancelTimer();
    if (this.waiting === null) return;

    const trip = this.waiting;
    this.waiting = null;
    this.saving = true;
    this.set(
      this.state.status === "failed"
        ? { ...this.state, retrying: true }
        : { status: "saving" },
    );

    try {
      await this.save(trip, { keepalive });
    } catch (error) {
      this.saving = false;
      this.failures += 1;
      // Edits made during the attempt are newer. Otherwise this version
      // still needs to be saved.
      this.waiting ??= trip;
      const willRetry = isRetryable(error) && this.failures <= RETRY_DELAYS_MS.length;
      this.set({ status: "failed", message: describe(error), retrying: false, willRetry });
      this.flushAfterSave = false;
      if (willRetry) {
        this.schedule(RETRY_DELAYS_MS[this.failures - 1]);
      }
      return;
    }

    this.saving = false;
    this.failures = 0;
    if (this.waiting === null) {
      this.flushAfterSave = false;
      this.set({ status: "saved" });
      return;
    }
    // More edits arrived while that save was in flight.
    this.set({ status: "pending" });
    if (this.flushAfterSave) {
      this.flushAfterSave = false;
      await this.flush({ keepalive: true });
    } else {
      this.schedule(this.delayMs);
    }
  };

  private schedule(delayMs: number): void {
    this.cancelTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, delayMs);
  }

  private cancelTimer(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private set(state: SaveState): void {
    this.state = state;
    for (const listener of this.listeners) listener();
  }
}
