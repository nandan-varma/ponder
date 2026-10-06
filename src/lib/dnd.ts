import { startDrag } from "@crabnebula/tauri-plugin-drag";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { create } from "zustand";
import { api, isDir } from "./api";
import { reload, useListing } from "./listing";
import { dirname } from "./path";
import { useStore } from "./store";
import { toast } from "./toast";
import { transfer } from "./transfer";

/**
 * Two drag paths:
 * - Inside the window we drag with plain pointer events: instant hover
 *   feedback, ⌥ to copy, Esc to cancel, and no IPC per mouse move.
 * - When the pointer leaves the window mid-drag we hand off to a native drag
 *   session (tauri-plugin-drag) so files land in Finder, editors, mail, etc.
 * Drops from other apps arrive as Tauri drag-drop events.
 * Drop targets are any element with `data-drop="<folder path>"`.
 */

/** Drop target id for the sidebar's free space: folders dropped there get pinned. */
export const PIN_ZONE = "ponder:pin";

interface DragState {
  /** Paths being dragged inside the window; null for drags from other apps. */
  paths: string[] | null;
  /** Folder (or PIN_ZONE) under the pointer. */
  target: string | null;
  copy: boolean;
  x: number;
  y: number;
}

export const useDrag = create<DragState | null>(() => null);

const targetAt = (x: number, y: number) =>
  document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-drop]")?.dataset.drop ?? null;

/** A target that would be a no-op or invalid (into itself, or where it already is). */
const pointless = (paths: string[], target: string) =>
  target !== PIN_ZONE && paths.every((p) => p === target || target.startsWith(p + "/") || dirname(p) === target);

const outside = (e: MouseEvent) => e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth - 1 || e.clientY >= innerHeight - 1;

export function startInternalDrag(paths: string[], e: MouseEvent) {
  let springTimer: ReturnType<typeof setTimeout> | null = null;
  let springTarget: string | null = null;
  let openedFolder: string | null = null;
  const clearSpring = () => {
    if (springTimer) clearTimeout(springTimer);
    springTimer = null;
    springTarget = null;
  };
  const update = (ev: MouseEvent) => {
    const t = targetAt(ev.clientX, ev.clientY);
    const target = t && !pointless(paths, t) ? t : openedFolder === useListing.getState().path ? openedFolder : null;
    useDrag.setState({ paths, x: ev.clientX, y: ev.clientY, copy: ev.altKey, target });
    if (target !== springTarget) {
      clearSpring();
      if (target && target !== PIN_ZONE && target !== useListing.getState().path) {
        springTarget = target;
        springTimer = setTimeout(() => {
          springTimer = null;
          openedFolder = target;
          useStore.getState().navigate(target);
          // Keep the opened folder as the destination until the pointer moves.
          useDrag.setState((s) => s && { ...s, target });
        }, 700);
      }
    }
  };
  const end = () => {
    clearSpring();
    window.removeEventListener("mousemove", move, true);
    window.removeEventListener("mouseup", up, true);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("keyup", key, true);
    useDrag.setState(null, true);
  };
  const move = (ev: MouseEvent) => {
    if (!outside(ev)) return update(ev);
    // Left the window: continue as a native drag to other apps.
    end();
    void api
      .dragIcon(paths[0]!)
      .then((icon) => startDrag({ item: paths, icon, mode: "copy" }))
      .catch((err) => toast(String(err), "error"));
  };
  const up = (ev: MouseEvent) => {
    const { target } = useDrag.getState() ?? {};
    end();
    ev.preventDefault();
    if (target) void drop(paths, target, ev.altKey);
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") end();
    else if (ev.key === "Alt") useDrag.setState((s) => s && { ...s, copy: ev.type === "keydown" });
  };
  window.addEventListener("mousemove", move, true);
  window.addEventListener("mouseup", up, true);
  window.addEventListener("keydown", key, true);
  window.addEventListener("keyup", key, true);
  update(e);
}

async function drop(paths: string[], target: string, copy: boolean) {
  if (target === PIN_ZONE) return pinFolders(paths);
  const sources = paths.filter((p) => !pointless([p], target));
  if (!sources.length) return;
  const done = await transfer(sources, target, !copy);
  if (!done) return;
  const n = done.created.length;
  if (!done.cancelled && !done.error && n) toast(`${copy ? "Copied" : "Moved"} ${n} item${n === 1 ? "" : "s"} to ${target.split("/").pop() || "/"}`);
  await reload();
  if (target === useListing.getState().path) useStore.getState().select(done.created);
}

/** Drops from other apps. Same targets; falls back to the current folder. */
export function listenForExternalDrops() {
  return getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type === "leave") return useDrag.setState(null, true);
    // Positions are physical pixels.
    const x = payload.position.x / devicePixelRatio;
    const y = payload.position.y / devicePixelRatio;
    const target = targetAt(x, y) ?? useListing.getState().path;
    if (payload.type !== "drop") return useDrag.setState({ paths: null, target, copy: false, x, y });
    useDrag.setState(null, true);
    // We can't tell where foreign items come from, so never remove them: copy.
    void drop(payload.paths, target, true);
  });
}

async function pinFolders(paths: string[]) {
  const entries = await Promise.all(paths.map((p) => api.stat(p).catch(() => null)));
  const dirs = entries.flatMap((e) => (e && isDir(e) ? [e.path] : []));
  if (!dirs.length) return toast("Only folders can be pinned");
  // Read after the await: togglePin on an already-pinned folder would unpin it.
  const { pinned, togglePin } = useStore.getState();
  dirs.filter((p) => !pinned.includes(p)).forEach(togglePin);
}

/** Folder currently highlighted as the drop target. */
export const useDropTarget = () => useDrag((s) => s?.target ?? null);
