"use client";

import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

const stops = [.1, .15, .2, .25, .33, .4, .5, .6, .75, .9, 1, 1.15, 1.3, 1.5, 1.75, 2];
const max = stops.at(-1)!;
const min = .04;
type Point = { x: number; y: number };
type View = { scale: number; fit: boolean };
const normal: View = { scale: 1, fit: false };
const rowContents = "[data-row] > [data-summary], [data-draft-row] > [data-draft-summary], [data-column] > section > header > h2";

// A wrapped address should make just that row taller across the board.
// Measure the content, never the stretched row, so shortening text shrinks
// the row again. Batch reads before writes and stay in unzoomed CSS pixels.
function alignRows(list: HTMLElement) {
  const multi = Number(getComputedStyle(list).getPropertyValue("--columns")) > Number(list.dataset.zoom || 1);
  const heights = new Map<string, number>();
  const rows = Array.from(list.querySelectorAll<HTMLElement>(rowContents),
    content => {
      const row = content.parentElement!;
      const key = row.dataset.row ?? row.dataset.draftRow ?? "heading";
      if (multi) {
        const height = parseFloat(getComputedStyle(content).height);
        heights.set(key, Math.max(heights.get(key) ?? 0, height));
      }
      return { row, key };
    });
  for (const { row, key } of rows) {
    const height = heights.get(key);
    const size = height ? Math.ceil(height) + "px" : "";
    if (row.style.getPropertyValue("--content-height") !== size) row.style.setProperty("--content-height", size);
  }
}

// Keep the scroller in screen pixels. Only the day contents and grid tracks
// change size. Portals (editors, menus) and the surrounding UI stay full size.
function paint(list: HTMLElement, scale: number, detail = scale) {
  list.style.setProperty("--scale", String(scale));
  list.style.setProperty("--boost", String(Math.min(2.5, Math.max(1, .69 / detail))));
  list.style.setProperty("--unit", (1 / detail) + "px");
  list.dataset.detail = detail < .26 ? "mini" : detail < .74 ? "compact" : "full";
  list.toggleAttribute("data-zoomed", scale !== 1);
  list.toggleAttribute("data-overview", scale < 1);
  list.dataset.zoom = String(scale);
}

function fitDays(list: HTMLElement) {
  list.setAttribute("data-fit", "");
  list.removeAttribute("data-tight");
  const columns = Number(getComputedStyle(list).getPropertyValue("--columns"));
  const across = Math.min(1, columns / list.childElementCount);
  paint(list, across);
  alignRows(list);
  // The top of the board includes the title and toolbar. Reserve the bottom
  // corners for Travelbot and the view controls, even on a short laptop.
  const start = list.getBoundingClientRect().top + window.scrollY;
  const height = Math.max(110, window.innerHeight - Math.min(start, 250) - 86);
  let scale = across;
  if (list.offsetHeight > height) {
    const compact = Math.min(.72, across);
    paint(list, compact);
    alignRows(list);
    if (list.offsetHeight > height) {
      list.setAttribute("data-tight", "");
      alignRows(list);
    }
    scale = compact * Math.min(1, (height - 14) / list.offsetHeight);
    paint(list, scale, compact);
  }
  list.scrollLeft = 0;
  return scale;
}

function manual(list: HTMLElement, scale: number) {
  list.removeAttribute("data-fit");
  list.removeAttribute("data-tight");
  paint(list, scale);
}

// Keep the same location under a pinch, even if the board switches density.
// On button clicks anchor the center of the visible portion of the board.
function anchor(list: HTMLElement, point?: Point) {
  const rect = list.getBoundingClientRect();
  const x = point?.x ?? (rect.left + rect.right) / 2;
  const y = point?.y ?? (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
  const cols = Array.from(list.children);
  const column = cols.find(c => c.getBoundingClientRect().right > x) ?? cols.at(-1)!;
  const locate = (el: Element) => {
    const box = el.getBoundingClientRect();
    return { dx: (x - box.left) / box.width, dy: (y - box.top) / box.height };
  };
  const row = Array.from(column.querySelectorAll("[data-row]")).find(r => r.getBoundingClientRect().bottom > y);
  const { dx } = locate(column);
  const { dy } = locate(row ?? column);
  return () => {
    const col = column.getBoundingClientRect();
    list.scrollLeft += col.left + col.width * dx - x;
    if (point || rect.top < 0) {
      const box = (row ?? column).getBoundingClientRect();
      window.scrollBy({ top: box.top + box.height * dy - y, behavior: "instant" });
    }
  };
}

function useAlignedRows(list: RefObject<HTMLOListElement | null>, content: unknown) {
  useLayoutEffect(() => {
    const el = list.current!;
    if (el.childElementCount < 2) return;
    const observer = new ResizeObserver(() => alignRows(el));
    for (const node of el.querySelectorAll(rowContents)) {
      observer.observe(node);
    }
    alignRows(el);
    return () => observer.disconnect();
  }, [list, content]);
}

export function useBoardZoom(list: RefObject<HTMLOListElement | null>, content: unknown) {
  const [view, setView] = useState(normal);
  const current = useRef(normal);

  const update = useCallback((next: View) => {
    current.current = next;
    setView(next);
  }, []);

  const zoom = useCallback((value: number, point?: Point) => {
    const el = list.current!;
    const scale = Math.min(max, Math.max(Math.min(min, current.current.scale), value));
    if (scale === current.current.scale && !current.current.fit) return;
    const restore = anchor(el, point);
    manual(el, scale);
    restore();
    update({ scale, fit: false });
  }, [list, update]);

  const zoomBy = useCallback((factor: number, x: number, y: number) => {
    zoom(current.current.scale * factor, { x, y });
  }, [zoom]);

  const fit = useCallback(() => {
    const el = list.current!;
    update({ scale: fitDays(el), fit: true });
    window.scrollTo({ top: 0, behavior: "instant" });
  }, [list, update]);

  useAlignedRows(list, content);

  // Fit is local to this tab. Recalculate after an edit, a resize or a side
  // panel opening, without sending a trip change or snapping a reader back.
  useLayoutEffect(() => {
    if (!view.fit) return;
    const el = list.current!;
    let width = el.clientWidth;
    function refresh() {
      width = el.clientWidth;
      const scale = fitDays(el);
      if (scale !== current.current.scale) update({ scale, fit: true });
    }
    refresh();
    const cover = el.parentElement?.previousElementSibling;
    let coverHeight = cover?.clientHeight;
    const observer = new ResizeObserver(() => {
      if (width !== el.clientWidth || cover?.clientHeight !== coverHeight) {
        coverHeight = cover?.clientHeight;
        refresh();
      }
    });
    observer.observe(el);
    if (cover) observer.observe(cover);
    window.addEventListener("resize", refresh);
    return () => { observer.disconnect(); window.removeEventListener("resize", refresh); };
  }, [view.fit, list, content, update]);

  function step(direction: number) {
    const value = view.scale;
    const next = direction > 0 ? stops.find(x => x > value + .001) ?? max
      : stops.findLast(x => x < value - .001) ?? min;
    zoom(next);
  }

  function focusDay(index: number) {
    const el = list.current!;
    if (current.current.scale < 1 || current.current.fit) {
      manual(el, 1);
      update(normal);
    }
    const header = el.children[index]?.querySelector("header");
    header?.scrollIntoView({ block: "nearest", inline: "start", behavior: "instant" });
  }

  return {
    ...view, zoomBy, step, focusDay, fitAll: fit, reset: () => zoom(1),
    canGrow: view.scale < max, canShrink: view.scale > min,
  };
}
