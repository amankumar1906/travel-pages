"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import type { Cursor, Peer, RoomMessage } from "@itinerary/schema";

export type LiveRoom = {
  id: string;
  name: string;
  connected: boolean;
  peers: Peer[];
  messages: RoomMessage[];
  setName: (name: string) => void;
  send: (text: string) => Promise<boolean>;
  isMine: (sender: string) => boolean;
  error: string;
};

type Event =
  | {type: "welcome"; id: string; version: string; messages: RoomMessage[]}
  | {type: "version"; version: string}
  | {type: "presence"; peer: Peer}
  | {type: "leave"; id: string}
  | {type: "message"; message: RoomMessage}
  | {type: "error"; message: string};

const guest = () => "Traveller " + (100 + Math.floor(Math.random() * 900));
const nameKey = "travelpages.displayName";
const clamp = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;

// Separate subscriptions prevent every cursor movement from re-rendering
// the entire board. Presence and uncommitted typing never enter autosave.
class Room {
  private listeners = new Set<() => void>();
  private socket?: WebSocket;
  private version = "";
  private revision?: string;
  private senderIds = new Set<string>();
  private pending?: { text: string; resolve: (ok: boolean) => void; timer: ReturnType<typeof setTimeout> };
  private cursor: Cursor | null = null;
  private editing: string | null = null;
  private title?: string;
  private blocked = false;
  private planning = false;

  private state: LiveRoom = {
    id: "", name: "", connected: false, peers: [], messages: [], error: "",
    setName: value => {
      const name = value.trim().slice(0, 32);
      if (!name) return;
      try { localStorage.setItem(nameKey, name); } catch { /* Private window. */ }
      this.publish({ name });
      this.presence();
    },
    isMine: sender => this.senderIds.has(sender),
    send: async value => {
      const text = value.trim();
      const ws = this.socket;
      if (this.pending || !text || text.length > 1000 || ws?.readyState !== WebSocket.OPEN || !this.state.connected) return false;
      this.publish({ error: "" });
      // One outstanding message per tab. Only a committed echo from this
      // connection can acknowledge it. Never replay an uncertain send.
      return new Promise<boolean>(resolve => {
        const timer = setTimeout(() => {
          this.delivery("Couldn’t confirm delivery. Check the chat before resending.");
          ws.close();
        }, 15_000);
        this.pending = { text, resolve, timer };
        try { ws.send(JSON.stringify({ type: "message", text })); }
        catch { this.delivery("Couldn’t send that message. Please retry."); }
      });
    },
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.state;
  getVersion = () => this.version;
  getConnection = () => this.state.id;
  setRevision(revision: string) {
    if (this.revision === revision) return;
    this.revision = revision;
    this.cursor = null;
    this.presence();
  }

  private delivery(error = "") {
    if (this.pending) {
      clearTimeout(this.pending.timer);
      this.pending.resolve(!error);
      this.pending = undefined;
    }
    this.publish({ error });
  }

  private rememberSender(trip: string, id: string, history: RoomMessage[]) {
    // Keep only identities still represented in the last 50 messages.
    // IDs are assigned by the server and are only used for the “You” label.
    const key = "travelpages.senders." + trip;
    try {
      const saved: unknown = JSON.parse(sessionStorage.getItem(key) || "[]");
      if (Array.isArray(saved)) for (const value of saved) this.senderIds.add(value);
    } catch { /* Session storage may be unavailable. */ }
    this.senderIds = new Set(history.map(m => m.sender).filter(sender => this.senderIds.has(sender)));
    this.senderIds.add(id);
    try { sessionStorage.setItem(key, JSON.stringify([...this.senderIds])); } catch { /* In-memory only. */ }
  }
  getTitle = () => this.state.peers.find(p => p.editing === "title" && p.title)?.title;
  isBlocked = () => this.blocked;
  hasPlanner = () => this.state.peers.some(p => p.editing === "planning");
  setPlanning(planning: boolean) {
    if (this.planning === planning) return;
    this.planning = planning;
    this.presence();
  }

  private publish(changes: Partial<LiveRoom>) {
    this.state = { ...this.state, ...changes };
    this.listeners.forEach(fn => fn());
  }

  private receive(event: Event, trip: string) {
    if ("version" in event && event.version > this.version) this.version = event.version;
    switch (event.type) {
      case "welcome":
        this.rememberSender(trip, event.id, event.messages);
        this.publish({ id: event.id, connected: true, messages: event.messages, peers: [] });
        this.presence();
        break;
      case "version":
        this.listeners.forEach(fn => fn());
        break;
      case "presence": {
        const { peer } = event;
        if (peer.id === this.state.id) break;
        const peers = [...this.state.peers];
        const index = peers.findIndex(p => p.id === peer.id);
        if (index === -1) peers.push(peer);
        else peers[index] = peer;
        this.publish({ peers });
        break;
      }
      case "leave":
        this.publish({ peers: this.state.peers.filter(p => p.id !== event.id) });
        break;
      case "message":
        if (event.message.sender === this.state.id && event.message.text === this.pending?.text) this.delivery();
        if (!this.state.messages.some(m => m.id === event.message.id)) {
          this.publish({ messages: [...this.state.messages, event.message].slice(-50) });
        }
        break;
      case "error": this.delivery(event.message); break;
    }
  }

  private presence() {
    const ws = this.socket;
    if (ws?.readyState !== WebSocket.OPEN || !this.state.connected || ws.bufferedAmount > 32_768) return;
    ws.send(JSON.stringify({
      type: "presence", name: this.state.name, revision: this.revision, cursor: this.cursor, editing: this.planning ? "planning" : this.editing,
      ...(!this.planning && this.editing === "title" && this.title && { title: this.title }),
    }));
  }

  connect(id: string, onMissing: () => void) {
    let name = this.state.name || guest();
    try {
      const saved = localStorage.getItem(nameKey)?.trim().slice(0, 32);
      if (saved) name = saved;
      else localStorage.setItem(nameKey, name);
    } catch { /* Storage may be disabled. Keep the name for this session. */ }
    this.publish({ name, connected: false, peers: [] });
    let closed = false;
    let attempt = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    function address() {
      const protocol = location.protocol === "https:" ? "wss:" : "ws:";
      return protocol + "//" + location.host + "/live/" + id;
    }
    const start = () => {
      clearTimeout(retry);
      if (closed || this.socket || navigator.onLine === false) return;
      const ws = new WebSocket(address());
      this.socket = ws;
      ws.onmessage = e => {
        if (this.socket !== ws || typeof e.data !== "string") return;
        let event: Event;
        try { event = JSON.parse(e.data); } catch { return; }
        if (event.type === "welcome") attempt = 0;
        this.receive(event, id);
      };
      ws.onclose = ({ code }) => {
        if (ws !== this.socket || closed) return;
        this.socket = undefined;
        if (this.pending) this.delivery("Connection lost. Check the chat before resending.");
        this.publish({ connected: false, peers: [] });
        if (code === 4404) {
          closed = true;
          onMissing();
          return;
        }
        if (code === 1008 || !navigator.onLine) return;
        // Reconnect only a broken socket. A welcome carries the latest revision.
        retry = setTimeout(start, Math.min(30000, 600 * 2 ** attempt++) * (.8 + Math.random() * .4));
      };
    };
    let flush: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      flush ??= setTimeout(() => { flush = undefined; this.presence(); }, 80);
    };
    const pointer = (event: PointerEvent) => {
      if (document.hidden || !this.state.peers.length || event.pointerType === "touch") return;
      const element = event.target instanceof Element && event.target.closest<HTMLElement>("[data-live]");
      if (!element) {
        if (this.cursor) { this.cursor = null; schedule(); }
        return;
      }
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height) return;
      this.cursor = {
        anchor: element.dataset.live!, x: clamp((event.clientX - box.left) / box.width),
        y: clamp((event.clientY - box.top) / box.height),
      };
      schedule();
    };
    const leave = () => { this.cursor = null; schedule(); };
    const activity = () => {
      const field = document.activeElement;
      const title = field instanceof HTMLTextAreaElement && field.dataset.live === "title" ? field : null;
      const editor = document.querySelector("dialog[open][data-editing]");
      const lifted = document.querySelector("[data-lifted][data-live]");
      const blocked = !!(title || editor || lifted || document.querySelector("dialog[open][data-form]"));
      // Switching tabs leaves the dialog and its unsaved draft open. Only
      // transient interactions such as typing a title or dragging end on hide.
      const editing = editor?.getAttribute("data-editing") ??
        (document.hidden ? null : title ? "title" : lifted?.getAttribute("data-live") ?? null);
      if (this.blocked !== blocked) {
        this.blocked = blocked;
        this.listeners.forEach(fn => fn());
      }
      if (this.editing !== editing) {
        this.editing = editing;
        this.title = undefined;
        schedule();
      }
    };
    const input = (event: globalThis.Event) => {
      const field = event.target;
      if (!document.hidden && field instanceof HTMLTextAreaElement && field.dataset.live === "title") {
        this.editing = "title";
        this.title = field.value.slice(0, 120);
        schedule();
      }
    };
    const afterFocus = () => queueMicrotask(activity);
    const visible = () => { if (document.hidden) leave(); activity(); };
    const observer = new MutationObserver(activity);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open", "data-lifted"] });
    document.addEventListener("input", input);
    document.addEventListener("focusin", activity);
    document.addEventListener("focusout", afterFocus);
    document.addEventListener("pointermove", pointer, { passive: true });
    document.addEventListener("pointerleave", leave);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", start);
    window.addEventListener("pageshow", start);
    // Avoid an extra handshake when React replays mount effects in development.
    queueMicrotask(start);
    return () => {
      closed = true;
      clearTimeout(retry);
      clearTimeout(flush);
      observer.disconnect();
      window.removeEventListener("online", start);
      window.removeEventListener("pageshow", start);
      document.removeEventListener("input", input);
      document.removeEventListener("focusin", activity);
      document.removeEventListener("focusout", afterFocus);
      document.removeEventListener("pointermove", pointer);
      document.removeEventListener("pointerleave", leave);
      document.removeEventListener("visibilitychange", visible);
      if (this.pending) this.delivery("Check the chat before resending.");
      this.socket?.close();
      this.socket = undefined;
    };
  }
}

export function useLiveRoom(id: string, onMissing: () => void, planning = false) {
  const [room] = useState(() => new Room());
  useEffect(() => room.connect(id, onMissing), [room, id, onMissing]);
  useEffect(() => room.setPlanning(planning), [room, planning]);
  return {
    room,
    hasPlanner: useSyncExternalStore(room.subscribe, room.hasPlanner, room.hasPlanner),
    connection: useSyncExternalStore(room.subscribe, room.getConnection, room.getConnection),
    version: useSyncExternalStore(room.subscribe, room.getVersion, room.getVersion),
    remoteTitle: useSyncExternalStore(room.subscribe, room.getTitle, room.getTitle),
    blocked: useSyncExternalStore(room.subscribe, room.isBlocked, room.isBlocked),
  };
}

export function useRoomSnapshot(room: Room) {
  return useSyncExternalStore(room.subscribe, room.snapshot, room.snapshot);
}
