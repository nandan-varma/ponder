import { startDrag } from "@crabnebula/tauri-plugin-drag";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { create } from "zustand";
import { api, isDir } from "./api";
import { reload, useListing } from "./listing";
import { accepts, PIN_ZONE, targetAt, transferable, type DropTarget } from "./dropTarget";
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

const outside = (e: MouseEvent) => e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth - 1 || e.clientY >= innerHeight - 1;

export function startInternalDrag(paths: string[], e: MouseEvent) {
  let springTimer: ReturnType<typeof setTimeout> | null = null;
  let springTarget: DropTarget | null = null;
  let openedFolder: string | null = null;
  const clearSpring = () => {
    if (springTimer) clearTimeout(springTimer);
    springTimer = null;
    springTarget = null;
  };
  const update = (ev: MouseEvent) => {
    const hit = targetAt(ev.clientX, ev.clientY);
    const target = hit && accepts(paths, hit.path) ? hit.path : openedFolder === useListing.getState().path ? openedFolder : null;
    useDrag.setState({ paths, x: ev.clientX, y: ev.clientY, copy: ev.altKey, target });
    if (target !== springTarget?.path || hit?.tabId !== springTarget?.tabId) {
      clearSpring();
      if (target && target !== PIN_ZONE && (hit?.tabId || target !== useListing.getState().path)) {
        springTarget = hit;
        springTimer = setTimeout(() => {
          springTimer = null;
          openedFolder = target;
          if (hit?.tabId) useStore.getState().selectTab(hit.tabId);
          else useStore.getState().navigate(target);
          // Keep the opened folder as the destination until the pointer moves.
          useDrag.setState((s) => s && { ...s, target });
        }, 700);
      }
    }
  };
  const end = () => {
    clearSpring();
    window.removeEventListener("mousemove", move, true);
    document.removeEventListener("mouseleave", leave, true);
    window.removeEventListener("mouseup", up, true);
    window.removeEventListener("keydown", key, true);
    window.removeEventListener("keyup", key, true);
    useDrag.setState(null, true);
  };
  const handoff = () => {
    end();
    void api.dragIcon(paths[0]!)
      .then((icon) => startDrag({ item: paths, icon, mode: "copy" }))
      .catch((err) => toast(String(err), "error"));
  };
  const move = (ev: MouseEvent) => {
    if (outside(ev)) handoff();
    else update(ev);
  };
  const leave = (ev: MouseEvent) => {
    if (!ev.relatedTarget) handoff();
  };
  const up = (ev: MouseEvent) => {
    const hit = targetAt(ev.clientX, ev.clientY);
    const target = hit && accepts(paths, hit.path) ? hit.path
      : openedFolder === useListing.getState().path ? openedFolder : null;
    end();
    ev.preventDefault();
    if (target) void drop(paths, target, ev.altKey);
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") end();
    else if (ev.key === "Alt") useDrag.setState((s) => s && { ...s, copy: ev.type === "keydown" });
  };
  window.addEventListener("mousemove", move, true);
  document.addEventListener("mouseleave", leave, true);
  window.addEventListener("mouseup", up, true);
  window.addEventListener("keydown", key, true);
  window.addEventListener("keyup", key, true);
  update(e);
}

async function drop(paths: string[], target: string, copy: boolean) {
  if (target === PIN_ZONE) return pinFolders(paths);
  const sources = transferable(paths, target);
  if (!sources.length) return;
  const done = await transfer(sources, target, !copy);
  if (!done) return;
  const n = done.created.length;
  if (!done.cancelled && !done.error && n) toast(`${copy ? "Copied" : "Moved"} ${n} item${n === 1 ? "" : "s"} to ${target.split("/").pop() || "/"}`);
  await reload();
  if (target === useListing.getState().path) useStore.getState().select(done.created);
}

/** Native Finder drops use the same destinations and spring opening as local drags. */
export function listenForExternalDrops() {
  let paths: string[] = [];
  let hover: DropTarget | null = null;
  let openedFolder: string | null = null;
  let springTimer: ReturnType<typeof setTimeout> | null = null;
  const clearSpring = () => {
    if (springTimer) clearTimeout(springTimer);
    springTimer = null;
    hover = null;
  };
  const reset = () => {
    clearSpring();
    paths = [];
    openedFolder = null;
    useDrag.setState(null, true);
  };
  const listen = getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type === "leave") return reset();
    if (payload.type === "enter") paths = payload.paths;
    // Tauri reports physical pixels; DOM hit testing uses logical pixels.
    const x = payload.position.x / devicePixelRatio;
    const y = payload.position.y / devicePixelRatio;
    const hit = targetAt(x, y);
    const target = hit && accepts(paths, hit.path) ? hit.path
      : openedFolder === useListing.getState().path ? openedFolder : null;
    if (payload.type === "drop") {
      const destination = target ?? (hit ? null : useListing.getState().path);
      const dropped = payload.paths;
      reset();
      // Foreign drags have no reliable move intent. Copy them into Ponder.
      if (destination) void drop(dropped, destination, true);
      return;
    }
    useDrag.setState({ paths: null, target, copy: true, x, y });
    if (target === hover?.path && hit?.tabId === hover?.tabId) return;
    clearSpring();
    if (target && target !== PIN_ZONE && (hit?.tabId || target !== useListing.getState().path)) {
      hover = hit;
      springTimer = setTimeout(() => {
        springTimer = null;
        openedFolder = target;
        if (hit?.tabId) useStore.getState().selectTab(hit.tabId);
        else useStore.getState().navigate(target);
        useDrag.setState((state) => state && { ...state, target });
      }, 700);
    }
  });
  return listen.then((unlisten) => () => { reset(); unlisten(); });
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
