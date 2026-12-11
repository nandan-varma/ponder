import type { MouseEvent } from "react";
import { isApp, isDir, type Entry } from "./api";
import { open } from "./commands";
import { startInternalDrag } from "./dnd";
import { rangeTo } from "./keyboard";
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
  if (e.metaKey && e.detail === 2 && isDir(entry) && !isApp(entry)) return useStore.getState().newTab(entry.path);
  if (e.metaKey) {
    return select(selected ? selection.filter((p) => p !== entry.path) : [...selection, entry.path], entry.path);
  }
  if (e.shiftKey) {
    const range = rangeTo(useListing.getState().entries, anchor, entry.path);
    return range ? select(range, anchor) : select([entry.path], entry.path);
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
    if (wasOnlySelection && onName && !renaming) startRenameTimer(entry.path, set);
  };
  const cleanup = () => {
    window.removeEventListener("mousemove", move);
    window.removeEventListener("mouseup", up);
    window.removeEventListener("blur", cleanup);
  };
  window.addEventListener("mousemove", move);
  window.addEventListener("mouseup", up);
  window.addEventListener("blur", cleanup);
}

/** One pending click-to-rename at a time; pressing anywhere else cancels it. */
let renameTimer = 0;
function startRenameTimer(path: string, set: (patch: { renaming: string }) => void) {
  clearTimeout(renameTimer);
  renameTimer = window.setTimeout(() => {
    const s = useStore.getState();
    if (s.selection.length === 1 && s.selection[0] === path) set({ renaming: path });
  }, 600);
  window.addEventListener("mousedown", () => clearTimeout(renameTimer), { once: true });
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

/**
 * Calls `move` with the latest mousemove of each animation frame until the button is released
 * (resize handles). Store updates therefore happen at most once per frame, not per event.
 */
export function trackMouse(move: (e: globalThis.MouseEvent) => void) {
  let frame = 0;
  let pending: globalThis.MouseEvent | null = null;
  const flush = () => {
    frame = 0;
    const e = pending;
    pending = null;
    if (e) move(e);
  };
  const onMove = (e: globalThis.MouseEvent) => {
    pending = e;
    if (!frame) frame = requestAnimationFrame(flush);
  };
  const stop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    pending = null;
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", stop);
    window.removeEventListener("blur", stop);
  };
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", stop);
  window.addEventListener("blur", stop);
}
