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
  send: (text: string) => boolean;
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
    send: value => {
      const text = value.trim();
      if (!text || text.length > 1000 || this.socket?.readyState !== WebSocket.OPEN || !this.state.connected) return false;
      this.socket.send(JSON.stringify({ type: "message", text }));
      this.publish({ error: "" });
      return true;
    },
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  snapshot = () => this.state;
  getVersion = () => this.version;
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

  private receive(event: Event) {
    if ("version" in event && event.version > this.version) this.version = event.version;
    switch (event.type) {
      case "welcome":
        this.publish({ id: event.id, connected: true, messages: event.messages, error: "" });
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
        if (!this.state.messages.some(m => m.id === event.message.id)) {
          this.publish({ messages: [...this.state.messages, event.message].slice(-50) });
        }
        break;
      case "error": this.publish({ error: event.message }); break;
    }
  }

  private presence() {
    const ws = this.socket;
    if (ws?.readyState !== WebSocket.OPEN || !this.state.connected || ws.bufferedAmount > 32_768) return;
    ws.send(JSON.stringify({
      type: "presence", name: this.state.name, cursor: this.cursor, editing: this.planning ? "planning" : this.editing,
      ...(!this.planning && this.editing === "title" && this.title && { title: this.title }),
    }));
  }

  connect(id: string) {
    let name = this.state.name || guest();
    try { name = localStorage.getItem(nameKey)?.trim().slice(0, 32) || name; } catch { /* Use a guest name. */ }
    this.publish({ name });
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
        this.receive(event);
      };
      ws.onclose = ({ code }) => {
        if (ws !== this.socket || closed) return;
        this.socket = undefined;
        this.publish({ connected: false, peers: [] });
        if (code === 1008 || code === 4404 || !navigator.onLine) return;
        // Reconnect only a broken socket. A welcome carries the latest revision.
        retry = setTimeout(start, Math.min(30000, 600 * 2 ** attempt++) * (.8 + Math.random() * .4));
      };
    };
    let flush: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      flush ??= setTimeout(() => { flush = undefined; this.presence(); }, 80);
    };
    const pointer = (event: PointerEvent) => {
      if (!this.state.peers.length || event.pointerType === "touch") return;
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
      const editing = document.hidden ? null : title ? "title" :
        editor?.getAttribute("data-editing") ?? lifted?.getAttribute("data-live") ?? null;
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
      if (field instanceof HTMLTextAreaElement && field.dataset.live === "title") {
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
      this.socket?.close();
      this.socket = undefined;
    };
  }
}

export function useLiveRoom(id: string, planning = false) {
  const [room] = useState(() => new Room());
  useEffect(() => room.connect(id), [room, id]);
  useEffect(() => room.setPlanning(planning), [room, planning]);
  return {
    room,
    hasPlanner: useSyncExternalStore(room.subscribe, room.hasPlanner, room.hasPlanner),
    version: useSyncExternalStore(room.subscribe, room.getVersion, room.getVersion),
    remoteTitle: useSyncExternalStore(room.subscribe, room.getTitle, room.getTitle),
    blocked: useSyncExternalStore(room.subscribe, room.isBlocked, room.isBlocked),
  };
}

export function useRoomSnapshot(room: Room) {
  return useSyncExternalStore(room.subscribe, room.snapshot, room.snapshot);
}
