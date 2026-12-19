"use client";

import { memo, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Check, Link2, LoaderCircle, MessageCircle, MessagesSquare, Pencil, X } from "lucide-react";
import type { Cursor, Peer, RoomMessage } from "@itinerary/schema";
import type { LiveRoom } from "./useLiveRoom";
import styles from "./people.module.css";

// Keep each person's avatar, card outline and pointer the same colour.
const inks = ["#9c4328", "#23685d", "#3d5d8a", "#863956", "#676026", "#704b85", "#335d34"];
function ink(id: string) {
  let hash = 0;
  for (const char of id) hash = (31 * hash + char.charCodeAt(0)) >>> 0;
  return { "--ink-peer": inks[hash % inks.length] } as CSSProperties;
}

function Avatar({ name, id }: { name: string; id: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0]).join("");
  return <span className={styles.avatar} aria-hidden="true" title={name} style={ink(id)}>{initials.toUpperCase()}</span>;
}

function PeerLayer({ peers }: { peers: Peer[] }) {
  const layer = useRef<HTMLDivElement>(null);

  // Reproject the last socket positions into this browser's actual layout.
  // Also follow local scrolling, reflow and card replacement without a timer.
  function place() {
    const entries = layer.current?.querySelectorAll<HTMLElement>("[data-anchor]");
    if (!entries) return;
    for (const entry of entries) {
      const anchor = document.querySelector<HTMLElement>('[data-live="' + CSS.escape(entry.dataset.anchor!) + '"]');
      if (!anchor || !anchor.offsetWidth) { entry.hidden = true; continue; }
      const rect = anchor.getBoundingClientRect();
      const editing = entry.hasAttribute("data-peer-editing");
      const x = rect.left + rect.width * Number(entry.dataset.x ?? 0.5);
      const y = rect.top + rect.height * Number(entry.dataset.y ?? 0.5);
      // A mobile board can have several days outside the scrollport.
      entry.hidden = !anchor.contains(document.elementFromPoint(x, y));
      if (entry.hidden) continue;
      if (editing) {
        entry.style.width = rect.width + "px";
        entry.style.height = rect.height + "px";
        entry.style.transform = "translate(" + rect.left + "px, " + rect.top + "px)";
      } else {
        entry.dataset.align = x > window.innerWidth - 146 ? "left" : "right";
        entry.style.transform = "translate(" + x + "px, " + y + "px)";
      }
    }
  }
  useLayoutEffect(place);
  useLayoutEffect(() => {
    const root = document.getElementById("plan");
    const resize = new ResizeObserver(place);
    const edits = new MutationObserver(place);
    if (root) {
      resize.observe(root);
      edits.observe(root, { childList: true, subtree: true });
    }
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      resize.disconnect();
      edits.disconnect();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, []);

  const editing = new Map<string, Peer[]>();
  for (const peer of peers) {
    if (peer.editing) editing.set(peer.editing, [...(editing.get(peer.editing) ?? []), peer]);
  }
  return createPortal(
    <div className={styles.layer} ref={layer} aria-hidden="true">
      {[...editing].map(([anchor, people]) => (
        <div key={anchor} className={styles.editing} style={ink(people[0].id)}
          data-peer-editing={anchor} data-anchor={anchor}>
          <span>{people.map(person => person.name).join(", ")} · editing</span>
        </div>
      ))}
      {peers.map(peer => peer.cursor && peer.cursor.anchor !== peer.editing &&
        <Pointer key={peer.id} peer={peer} cursor={peer.cursor} />)}
    </div>, document.body,
  );
}

function Pointer({ peer, cursor }: { peer: Peer; cursor: Cursor }) {
  return <div className={styles.pointer} style={ink(peer.id)} data-peer-cursor={peer.id}
    data-anchor={cursor.anchor} data-x={cursor.x} data-y={cursor.y}>
    <svg width="18" height="21" viewBox="0 0 18 21" fill="currentColor">
      <path d="M1 1.5 16 12 9 13l-4 6Z" stroke="white" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
    <span>{peer.name}</span>
  </div>;
}

function Profile({ room }: { room: LiveRoom }) {
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const typing = draft !== null;
  useLayoutEffect(() => { if (typing) input.current?.select(); }, [typing]);

  function finish() {
    setDraft(null);
    requestAnimationFrame(() => edit.current?.focus());
  }

  return (
    <div className={styles.roster}>
      <div className={styles.person}>
        <Avatar name={room.name} id={room.id} />
        {typing ? (
          <form onSubmit={event => {
            event.preventDefault();
            if (!draft.trim()) return;
            room.setName(draft.trim());
            finish();
          }}>
            <input ref={input} aria-label="Your name" maxLength={32} value={draft}
              onChange={event => setDraft(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  finish();
                }
              }} />
            <button type="submit" aria-label="Save name" disabled={!draft.trim()}><Check size={17} /></button>
            <button type="button" aria-label="Cancel name change" onClick={finish}><X size={16} /></button>
          </form>
        ) : (
          <button type="button" ref={edit} aria-label={"Edit name, " + room.name + " (you)"} className={styles.rename}
            title="Edit name" onClick={() => setDraft(room.name)}>
            <span>{room.name} <small>(you)</small></span> <Pencil size={15} />
          </button>
        )}
      </div>
      {room.peers.map(peer => (
        <div className={styles.person} key={peer.id}>
          <Avatar name={peer.name} id={peer.id} />
          <span>{peer.name}</span>
          {peer.editing && <small>Editing</small>}
        </div>
      ))}
    </div>
  );
}

function Invite() {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(null), 3000);
    return () => clearTimeout(timer);
  }, [result]);

  return (
    <button type="button" className={styles.invite} aria-label="Copy invite link"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(location.origin + location.pathname);
          setResult("copied");
        } catch { setResult("failed"); }
      }}>
      {result === "copied" ? <Check size={15} /> : <Link2 size={16} />}
      <span aria-live="polite">{result === "copied" ? "Copied" : result === "failed" ? "Copy the page URL" : "Copy invite link"}</span>
    </button>
  );
}

const Message = memo(function Message({ item, mine }: { item: RoomMessage; mine: boolean }) {
  const sent = new Date(item.createdAt);
  return <div className={styles.message} data-mine={mine} style={ink(item.sender)}>
    <div><strong>{mine ? "You" : item.name}</strong>
      <time dateTime={item.createdAt} title={sent.toLocaleString()}>
        {sent.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
      </time>
    </div>
    <p>{item.text}</p>
  </div>;
});

export function People({ room }: { room: LiveRoom }) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const conversation = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const stick = useRef(true);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [seen, setSeen] = useState<string>();
  const last = room.messages.at(-1);
  const count = room.connected ? room.peers.length + 1 : 0;
  const unread = !open && last && !room.isMine(last.sender) && last.id !== seen;
  const presence = count ? count + " here" : "Connecting";

  useLayoutEffect(() => {
    if (!open) return;
    const element = document.getElementById(id)!;
    const button = trigger.current!;
    const place = () => {
      const rect = button.getBoundingClientRect();
      element.style.top = Math.max(8, Math.min(rect.bottom + 10, window.innerHeight - element.offsetHeight - 8)) + "px";
      element.style.left = Math.max(10, Math.min(rect.right - element.offsetWidth, window.innerWidth - element.offsetWidth - 10)) + "px";
    };
    place();
    stick.current = true;
    element.focus({ preventScroll: true });
    const resize = new ResizeObserver(place);
    resize.observe(button);
    window.addEventListener("resize", place);
    return () => {
      resize.disconnect();
      window.removeEventListener("resize", place);
    };
  }, [open, id]);

  useLayoutEffect(() => {
    const list = conversation.current;
    if (open && list && stick.current) list.scrollTop = list.scrollHeight;
  }, [open, last?.id]);

  function close() {
    setSeen(last?.id);
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const node = event.target as Node;
      if (!document.getElementById(id)?.contains(node) && !trigger.current?.contains(node)) {
        setSeen(last?.id);
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside);
    };
  }, [open, id, last?.id]);

  async function submit() {
    const message = draft.trim();
    if (sending || !message || !room.connected) return;
    setSending(true);
    stick.current = true;
    input.current?.focus();
    // The echo confirms persistence. Leave the draft in place on a rejection
    // or a lost connection so the sender can review it before retrying.
    try {
      if (await room.send(message)) setDraft("");
    } finally {
      setSending(false);
    }
  }

  return <>
    <button type="button" ref={trigger} className={styles.trigger} aria-label="Trip chat"
      aria-expanded={open} aria-controls={open ? id : undefined} aria-haspopup="dialog"
      title={"Trip chat · " + presence}
      aria-describedby={id + "-presence"}
      data-peer-count={count} onClick={() => open ? close() : setOpen(true)}>
      <MessageCircle size={19} />
      {room.peers.length > 0 && <span className={styles.faces} aria-hidden="true">
        {room.peers.slice(0, 2).map(peer => <Avatar key={peer.id} id={peer.id} name={peer.name} />)}
        {room.peers.length > 2 && <span>+{room.peers.length - 2}</span>}
      </span>}
      {count > 1 && <span className={styles.count}>{count}</span>}
      {unread && <span className={styles.unread} />}
    </button>
    <span hidden id={id + "-presence"}>{unread ? "New message · " + presence : presence}</span>
    {room.peers.length > 0 && <PeerLayer peers={room.peers} />}
    {open && createPortal(
      <div className={styles.panel} id={id} role="dialog" aria-label="Trip chat" tabIndex={-1}
        onKeyDown={event => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            close();
          }
        }}>
        <header>
          <div>
            <h2>Trip chat</h2>
            <span className={styles.status} data-online={room.connected}>
              {count ? count + " here" : "Connecting…"}
            </span>
          </div>
          <Invite />
          <button type="button" className={styles.close} aria-label="Close trip chat" onClick={close}><X size={18} /></button>
        </header>
        <Profile room={room} />
        <div className={styles.messages} ref={conversation} role="log" aria-label="Group messages"
          onScroll={event => {
            const list = event.currentTarget;
            stick.current = list.scrollHeight - list.clientHeight - list.scrollTop < 48;
          }}>
          {!last && <div className={styles.empty}>
            <MessagesSquare size={28} strokeWidth={1.45} />
            <h3>{count > 1 ? "Start the conversation" : "Bring your group along"}</h3>
            <p>{count > 1 ? "Share an idea or settle on a meeting place." : "Copy the invite link to plan and chat together."}</p>
          </div>}
          {room.messages.map(item => <Message item={item} mine={room.isMine(item.sender)} key={item.id} />)}
        </div>
        <footer>
          {room.error && <p className="error" role="alert">{room.error}</p>}
          <form aria-busy={sending} onSubmit={event => { event.preventDefault(); void submit(); }}>
            <textarea ref={input} aria-label="Message your group" placeholder="Message your group…" rows={1}
              value={draft} readOnly={sending} maxLength={1000} onChange={event => setDraft(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void submit();
                }
              }} />
            <button type="submit" aria-label="Send to trip" disabled={sending || !room.connected || !draft.trim()}>
              {sending ? <LoaderCircle size={18} className={styles.spin} /> : <ArrowUp size={18} />}
            </button>
          </form>
          <p>Anyone with the link can edit this trip and read the chat.</p>
        </footer>
      </div>, document.body,
    )}
  </>;
}
