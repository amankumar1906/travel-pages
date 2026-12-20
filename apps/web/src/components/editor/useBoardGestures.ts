"use client";

import { useEffect, useEffectEvent, type RefObject } from "react";

const editing = "input, textarea, select, [contenteditable], dialog, [role=dialog], [role=menu]";

export function useBoardGestures(
  list: RefObject<HTMLOListElement | null>,
  zoomBy: (factor: number, x: number, y: number) => void,
  cancelDrag: () => void,
) {
  const zoom = useEffectEvent(zoomBy);
  const cancel = useEffectEvent(cancelDrag);

  useEffect(() => {
    const board = list.current!;
    const listeners = new AbortController();
    const { signal } = listeners;
    let pan: { id: number; x: number; y: number; left: number; top: number } | undefined;
    let distance = 0;
    let gestureScale = 0;
    let suppressClick = false;
    let usedSpace = false;

    function reset() {
      if (pan && board.hasPointerCapture(pan.id)) board.releasePointerCapture(pan.id);
      pan = undefined;
      distance = 0;
      gestureScale = 0;
      usedSpace = false;
      delete board.dataset.grab;
      delete board.dataset.panning;
    }

    function keyDown(e: KeyboardEvent) {
      if (e.key === "Escape") return reset();
      if (e.key !== " " || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing ||
        !board.matches(":hover") || !(e.target instanceof Element) ||
        e.target.closest(editing + ", [data-handle]")) return;
      // Keep Space activation on focused buttons unless a pan actually starts.
      if (!e.target.closest("button, [role=button]")) e.preventDefault();
      board.dataset.grab = "";
    }

    function keyUp(e: KeyboardEvent) {
      if (e.key !== " ") return;
      if (usedSpace) e.preventDefault();
      usedSpace = false;
      delete board.dataset.grab;
    }

    function start(e: PointerEvent) {
      if (e.isPrimary) suppressClick = false;
      if (e.pointerType !== "mouse" || pan || e.defaultPrevented || !(e.target instanceof Element) ||
        e.target.closest(editing) || board.parentElement?.hasAttribute("data-dragging")) return;
      const space = board.hasAttribute("data-grab");
      if (e.button !== 1 && (e.button !== 0 || (!space && e.target.closest("button, a, [role=button], [data-row]")))) return;
      if (e.clientY >= board.getBoundingClientRect().top + board.clientHeight) return; // Native scrollbar
      e.preventDefault();
      e.stopPropagation();
      board.setPointerCapture(e.pointerId);
      pan = { id: e.pointerId, x: e.clientX, y: e.clientY, left: board.scrollLeft, top: window.scrollY };
      board.dataset.panning = "";
      usedSpace = space;
      suppressClick = true;
    }

    function move(e: PointerEvent) {
      if (!pan || pan.id !== e.pointerId) return;
      board.scrollLeft = pan.left + pan.x - e.clientX;
      window.scrollTo({ top: pan.top + pan.y - e.clientY, behavior: "instant" });
    }

    function end(e: PointerEvent) {
      if (pan?.id !== e.pointerId) return;
      pan = undefined;
      delete board.dataset.panning;
    }

    function click(e: MouseEvent) {
      if (!suppressClick || !e.detail) return;
      e.preventDefault();
      e.stopPropagation();
      suppressClick = false;
    }

    function wheel(e: WheelEvent) {
      if ((!e.ctrlKey && !e.metaKey) || !e.deltaY || e.defaultPrevented || !e.cancelable) return;
      e.preventDefault();
      if (pan || board.parentElement?.hasAttribute("data-dragging")) return;
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? innerHeight : 1;
      const pixels = Math.max(-120, Math.min(120, e.deltaY * unit));
      zoom(Math.exp(-pixels / 250), e.clientX, e.clientY);
    }

    // Safari on macOS sends gesture events for trackpad pinches. On touch
    // screens, let the two-finger handler below own the gesture instead.
    function gesture(e: Event) {
      if (distance || pan || board.parentElement?.hasAttribute("data-dragging")) return;
      const { scale, clientX, clientY } = e as MouseEvent & { scale: number };
      if (!scale) return;
      e.preventDefault();
      if (e.type === "gesturechange" && gestureScale) zoom(scale / gestureScale, clientX, clientY);
      gestureScale = e.type === "gestureend" ? 0 : scale;
    }

    function pinch(e: TouchEvent) {
      const [a, b] = Array.from(e.touches);
      if (e.touches.length !== 2 || !board.contains(a.target as Node) || !board.contains(b.target as Node)) {
        distance = 0;
        return;
      }
      if (e.cancelable) e.preventDefault();
      if (!distance) cancel();
      suppressClick = true;
      const next = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      if (next && distance) zoom(next / distance, (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
      distance = next;
    }

    window.addEventListener("blur", reset, { signal });
    window.addEventListener("keydown", keyDown, { signal });
    window.addEventListener("keyup", keyUp, { signal });
    board.addEventListener("pointerdown", start, { signal, capture: true });
    board.addEventListener("pointermove", move, { signal });
    board.addEventListener("pointerup", end, { signal });
    board.addEventListener("pointercancel", end, { signal });
    board.addEventListener("lostpointercapture", end, { signal });
    board.addEventListener("click", click, { signal, capture: true });
    board.addEventListener("auxclick", click, { signal, capture: true });
    board.addEventListener("wheel", wheel, { signal, passive: false });
    for (const type of ["gesturestart", "gesturechange", "gestureend"]) {
      board.addEventListener(type, gesture, { signal, passive: false });
    }
    board.addEventListener("touchstart", pinch, { signal, passive: false });
    board.addEventListener("touchmove", pinch, { signal, passive: false });
    board.addEventListener("touchend", pinch, { signal });
    board.addEventListener("touchcancel", pinch, { signal });
    return () => { listeners.abort(); reset(); };
  }, [list]);
}
