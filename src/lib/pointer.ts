import type { MouseEvent } from "react";
import { isDir, type Entry } from "./api";
import { open } from "./commands";
import { startInternalDrag } from "./dnd";
import { useListing } from "./listing";
import { showContextMenu } from "./menu";
import { useStore } from "./store";

const DRAG_THRESHOLD = 4;

/** Click semantics: ⌘ toggles, ⇧ extends a range, plain click selects; dragging moves (⌥ copies). */
export function itemMouseDown(e: MouseEvent, entry: Entry) {
  if (e.button !== 0) return;
  const { selection, anchor, select, renaming, set } = useStore.getState();
  const selected = selection.includes(entry.path);

  // ⌘-double-click opens a folder in a new tab, like Finder.
  if (e.metaKey && e.detail === 2 && isDir(entry) && !entry.name.endsWith(".app")) return useStore.getState().newTab(entry.path);
  if (e.metaKey) {
    return select(selected ? selection.filter((p) => p !== entry.path) : [...selection, entry.path], entry.path);
  }
  if (e.shiftKey && anchor) {
    const { entries } = useListing.getState();
    const a = entries.findIndex((x) => x.path === anchor);
    const b = entries.findIndex((x) => x.path === entry.path);
    const [lo, hi] = a < b ? [a, b] : [b, a];
    return select(entries.slice(lo, hi + 1).map((x) => x.path), anchor);
  }
  if (e.detail === 2) return void open(entry);

  // Clicking the name of an already-selected single item starts a rename after a pause.
  const wasOnlySelection = selected && selection.length === 1;
  const onName = (e.target as HTMLElement).closest("[data-name]") !== null;
  // Keep a multi-selection intact so it can be dragged as a group.
  if (!selected) select([entry.path]);

  const start = { x: e.clientX, y: e.clientY };
  let dragging = false;
  const move = (ev: globalThis.MouseEvent) => {
    if (dragging || Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < DRAG_THRESHOLD) return;
    dragging = true;
    cleanup();
    const paths = useStore.getState().selection;
    startInternalDrag(paths.length ? paths : [entry.path], ev);
  };
  const up = () => {
    cleanup();
    if (dragging) return;
    if (selected && !wasOnlySelection) select([entry.path]);
    if (wasOnlySelection && onName && !renaming) {
      const timer = setTimeout(() => {
        const s = useStore.getState();
        if (s.selection.length === 1 && s.selection[0] === entry.path) set({ renaming: entry.path });
      }, 600);
      window.addEventListener("mousedown", () => clearTimeout(timer), { once: true });
    }
  };
  const cleanup = () => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
}

export function itemContextMenu(e: MouseEvent, entry: Entry) {
  e.preventDefault();
  e.stopPropagation();
  const { selection, select } = useStore.getState();
  if (!selection.includes(entry.path)) select([entry.path]);
  void showContextMenu(true);
}

export function backgroundMouseDown(e: MouseEvent) {
  if (e.button === 0 && e.target === e.currentTarget) useStore.getState().select([]);
}

export function backgroundContextMenu(e: MouseEvent) {
  e.preventDefault();
  useStore.getState().select([]);
  void showContextMenu(false);
}

/** Calls `move` for each mousemove until the button is released (resize handles). */
export function trackMouse(move: (e: globalThis.MouseEvent) => void) {
  const up = () => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
}
