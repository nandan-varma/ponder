import { startDrag } from "@crabnebula/tauri-plugin-drag";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { create } from "zustand";
import { api, isDir } from "./api";
import { autoScrollFrame } from "./autoScroll";
import {
  actionLabel,
  isTrashPath,
  PIN_ZONE,
  samePath,
  targetAt,
  TERMINAL_ZONE,
  verdict,
  type DragOptions,
  type DropTarget,
  type Verdict,
} from "./dropTarget";
import { quiet } from "./log";
import { reload, useListing } from "./listing";
import { basename } from "./path";
import { isVirtual, tagName, useStore } from "./store";
import { attempt, toast } from "./toast";
import { transfer } from "./transfer";
import { trashPaths } from "./trash";

/**
 * Two drag paths:
 * - Inside the window we drag with plain pointer events: instant hover feedback, ⌥ copy /
 *   ⌘ move, Esc cancel, auto-scrolling near the list edges, and no IPC per mouse move.
 * - When the pointer leaves the window mid-drag we hand off to a native drag session
 *   (tauri-plugin-drag), so files land in Finder, editors, mail, etc.
 * Drops from other apps arrive as Tauri drag-drop events.
 * Drop targets are any element with `data-drop="<folder path>"`.
 */

export interface DragState {
  /** Paths dragged from this window; null for a drag from another app. */
  paths: string[] | null;
  /** Destination a drop would use; null when nothing valid is under the pointer. */
  target: string | null;
  /** What a drop would do, for the ghost ("Move to X", "Tag “Red”", "Can’t drop here"). */
  action: string | null;
  /** False when the pointer is over a destination that rejects the drag. */
  ok: boolean;
  /** Items the action applies to (not the whole selection when some can't go). */
  count: number;
  /** The first item the action applies to, for the ghost's icon and name. */
  lead: string | null;
  x: number;
  y: number;
  /** A drag from another application: no internal source list. */
  external: boolean;
}

export const useDrag = create<DragState | null>(() => null);

/** Whether a file drag is in progress; the keyboard keeps its hands off while one is. */
export const dragActive = () => useDrag.getState() !== null;

const SPRING_MS = 500;
/** How long the pointer must stay outside the window before the native drag takes over. */
const OUTSIDE_MS = 80;

interface Modifiers {
  alt: boolean;
  meta: boolean;
}

/** Strictly outside the window; being one pixel inside an edge is still an in-window drop. */
const outsideWindow = (x: number, y: number) => x < 0 || y < 0 || x >= innerWidth || y >= innerHeight;

/** The native drag a previous internal drag handed to the OS, so its own drop back counts as ours. */
let nativeSession: { paths: Set<string>; at: number } | null = null;
const NATIVE_TTL = 20_000;

/** A modal sheet owns the window: nothing behind it takes drops. */
const modalOpen = () => document.querySelector("dialog[open]") !== null;

/** Foreign drags with no target fall back to the active tab, but only while it's a real folder. */
function fallbackPath(): string | null {
  if (modalOpen()) return null;
  const s = useStore.getState();
  const active = s.tabs.find((t) => t.id === s.activeId)?.path;
  return active && !isVirtual(active) ? active : null;
}

/** Finder-like spring-loaded folders and tabs: hover for 500 ms and the folder opens. */
function springLoader(onOpen: () => void) {
  let timer = 0;
  let hover: string | null = null;
  let opened: string | null = null;
  return {
    reset() {
      clearTimeout(timer);
      timer = 0;
      hover = null;
      opened = null;
    },
    /** The path to drop into for `hit`, arming an opening when the drop would be accepted. */
    target(hit: DropTarget | null, accepted: boolean): string | null {
      const raw = hit?.path ?? null;
      if (raw !== hover) {
        clearTimeout(timer);
        timer = 0;
        hover = raw;
      }
      const openable =
        useStore.getState().springLoad && accepted && hit?.spring && raw !== null && raw !== PIN_ZONE && raw !== TERMINAL_ZONE &&
        !isTrashPath(raw) && tagName(raw) === undefined;
      if (openable && !timer) {
        timer = window.setTimeout(() => {
          timer = 0;
          opened = raw;
          if (hit!.tabId) useStore.getState().selectTab(hit!.tabId);
          else useStore.getState().navigate(raw!);
          onOpen();
        }, SPRING_MS);
      }
      // Once opened, the destination stays the opened folder while the pointer hovers no target.
      return raw ?? (opened && samePath(opened, useListing.getState().path) ? opened : null);
    },
  };
}

/** Paths known to be folders: the listing already says so; anything else is stat'ed once. */
function folderProbe(onChange: () => void) {
  const folders = new Set<string>();
  const known = new Map(useListing.getState().all.map((e) => [e.path, isDir(e)]));
  // Entries already listed need no stat: their kind is on hand.
  for (const [p, dir] of known) if (dir) folders.add(p);
  const probing = new Set<string>();
  return {
    folders,
    known,
    probe(paths: string[]) {
      for (const p of paths) {
        if (known.has(p) || probing.has(p)) continue;
        probing.add(p);
        void api.stat(p).then(
          (e) => {
            if (isDir(e)) {
              folders.add(e.path);
              onChange();
            }
          },
          quiet,
        );
      }
    },
  };
}

export function startInternalDrag(paths: string[], e: MouseEvent) {
  const sources = [...new Set(paths)];
  if (!sources.length) return;
  const icon = api.dragIcon(sources[0]!).catch(() => "");
  const crossings = new Map<string, boolean>();
  const crossed = new Set<string>();
  const folders = folderProbe(() => refresh());
  folders.probe(sources);

  let pointer = { x: e.clientX, y: e.clientY };
  let mods: Modifiers = { alt: e.altKey, meta: e.metaKey };
  let frame = 0;
  let offWindow = 0;
  let handingOff = false;
  let released = false;
  let done = false;
  const spring = springLoader(() => refresh());

  const options = (crossVolume: boolean): DragOptions => ({ folders: folders.folders, ...mods, crossVolume });

  /** Re-hit-tests under the pointer and publishes the ghost. */
  function refresh() {
    if (done || handingOff) return;
    const hit = targetAt(pointer.x, pointer.y);
    const raw = verdict(sources, hit?.path ?? null, options(false));
    const path = spring.target(hit, raw.kind !== "reject");
    let v = path === (hit?.path ?? null) ? raw : verdict(sources, path, options(false));
    if (v.kind === "transfer" && path) {
      const cache = crossings.get(path);
      if (cache === undefined) {
        if (!crossed.has(path)) {
          crossed.add(path);
          void api.crossVolume(v.paths, path).then((cross) => {
            crossings.set(path, cross);
            if (!done && !handingOff && targetAt(pointer.x, pointer.y)?.path === path) refresh();
          }, quiet);
        }
        v = verdict(sources, path, options(false));
      } else {
        v = verdict(sources, path, options(cache));
      }
    }
    const target = v.kind === "reject" ? null : path;
    // Only a destination under the pointer gets an action line; empty space says nothing.
    const label = hit || path ? actionLabel(v, path, useStore.getState().home) : null;
    useDrag.setState(
      { paths: sources, target, action: label?.text ?? null, ok: label?.ok ?? true, count: v.paths.length, lead: v.paths[0] ?? null, x: pointer.x, y: pointer.y, external: false },
      true,
    );
  }

  let handoffTimer = 0;

  const finish = () => {
    if (done) return;
    done = true;
    stop();
    spring.reset();
    clearTimeout(offWindow);
    clearTimeout(handoffTimer);
    offWindow = 0;
    handoffTimer = 0;
    useDrag.setState(null, true);
  };

  const cancel = () => finish();

  /** Hands the drag to the OS once the pointer has really left, not merely touched the edge. */
  const handoff = async () => {
    if (handingOff || done) return;
    handingOff = true;
    clearTimeout(offWindow);
    offWindow = 0;
    const preview = await icon;
    if (released || done) return finish();
    const mode = mods.alt ? "copy" : "move";
    nativeSession = { paths: new Set(sources.map((p) => p.toLowerCase())), at: performance.now() };
    try {
      await startDrag({ item: sources, icon: preview, mode });
    } catch (err) {
      toast(String(err), "error");
    } finally {
      finish();
    }
  };

  const onMove = (ev: MouseEvent) => {
    if (handingOff) return;
    mods = { alt: ev.altKey, meta: ev.metaKey };
    pointer = { x: ev.clientX, y: ev.clientY };
    if (outsideWindow(pointer.x, pointer.y)) {
      if (!offWindow) offWindow = window.setTimeout(() => void handoff(), OUTSIDE_MS);
      return;
    }
    clearTimeout(offWindow);
    offWindow = 0;
    refresh();
  };

  const onLeave = (ev: MouseEvent) => {
    if (!ev.relatedTarget) void handoff();
  };

  const onUp = async (ev: MouseEvent) => {
    if (handingOff) {
      released = true;
      return;
    }
    pointer = { x: ev.clientX, y: ev.clientY };
    mods = { alt: ev.altKey, meta: ev.metaKey };
    const hit = targetAt(pointer.x, pointer.y);
    const raw = verdict(sources, hit?.path ?? null, options(false));
    // A spring-opened folder stays the destination even if the pointer sits over its background.
    const path = spring.target(hit, raw.kind !== "reject");
    let v = path === (hit?.path ?? null) ? raw : verdict(sources, path, options(false));
    ev.preventDefault();
    if (v.kind === "transfer" && path) {
      // A drop can land before the hover's volume probe did; ask now so the rule still holds.
      const cross = crossings.get(path) ?? (await api.crossVolume(v.paths, path).catch(() => false));
      crossings.set(path, cross);
      v = verdict(sources, path, options(cross));
    }
    const target = v.kind === "reject" ? null : path;
    finish();
    if (v.kind !== "reject" && target) void perform(v, target);
  };

  const onKey = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") {
      if (ev.type === "keydown") {
        ev.preventDefault();
        ev.stopPropagation();
        cancel();
      }
      return;
    }
    if (ev.key !== "Alt" && ev.key !== "Meta") return;
    const next = { alt: mods.alt, meta: mods.meta };
    if (ev.key === "Alt") next.alt = ev.type === "keydown";
    else next.meta = ev.type === "keydown";
    if (next.alt === mods.alt && next.meta === mods.meta) return;
    mods = next;
    refresh();
  };

  const onBlur = () => finish();
  const onVisibility = () => document.visibilityState === "hidden" && finish();

  const tick = () => {
    if (done) return;
    frame = requestAnimationFrame(tick);
    if (handingOff) return;
    if (autoScrollFrame(pointer.x, pointer.y)) refresh();
  };

  function stop() {
    window.removeEventListener("mousemove", onMove, true);
    window.removeEventListener("mouseup", onUp, true);
    document.removeEventListener("mouseleave", onLeave, true);
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("keyup", onKey, true);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("pointercancel", onBlur);
    document.removeEventListener("visibilitychange", onVisibility);
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  }

  window.addEventListener("mousemove", onMove, true);
  window.addEventListener("mouseup", onUp, true);
  document.addEventListener("mouseleave", onLeave, true);
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("keyup", onKey, true);
  window.addEventListener("blur", onBlur);
  window.addEventListener("pointercancel", onBlur);
  document.addEventListener("visibilitychange", onVisibility);
  frame = requestAnimationFrame(tick);
  refresh();
}

function internalNative(paths: string[]) {
  if (!nativeSession || performance.now() - nativeSession.at > NATIVE_TTL) return null;
  return paths.length === nativeSession.paths.size && paths.every((p) => nativeSession!.paths.has(p.toLowerCase()))
    ? nativeSession
    : null;
}

/** Drops from other apps use the same destinations, spring opening and policy as local drags. */
export function listenForExternalDrops() {
  let paths: string[] = [];
  let pointer = { x: 0, y: 0 };
  // A folder discovered by stat can turn a rejecting target into a valid one.
  const folders = folderProbe(() => {
    const { v, path, over } = evaluate();
    publish(v, path, over);
  });

  let frame = 0;
  const reset = () => {
    paths = [];
    folders.folders.clear();
    useDrag.setState(null, true);
    spring.reset();
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };

  const publish = (v: Verdict, path: string | null, over: boolean) => {
    const target = v.kind === "reject" ? null : path;
    const label = over ? actionLabel(v, path, useStore.getState().home) : null;
    useDrag.setState(
      { paths: null, target, action: label?.text ?? null, ok: label?.ok ?? true, count: v.paths.length, lead: v.paths[0] ?? null, x: pointer.x, y: pointer.y, external: true },
      true,
    );
  };

  const spring = springLoader(() => {
    const { v, path } = evaluate();
    publish(v, path, true);
  });

  function evaluate(): { v: Verdict; target: string | null; path: string | null; over: boolean } {
    const native = internalNative(paths);
    // Foreign drags copy; paths this window dragged out come back under the normal Finder rule.
    const opts: DragOptions = { folders: folders.folders, alt: !native, meta: false, crossVolume: false };
    const hit = targetAt(pointer.x, pointer.y);
    const fallback = hit ? null : fallbackPath();
    const rawPath = hit?.path ?? fallback;
    const first = verdict(paths, rawPath, opts);
    const path = spring.target(hit, first.kind !== "reject") ?? fallback;
    const v = path === rawPath ? first : verdict(paths, path, opts);
    return { v, target: v.kind === "reject" ? null : path, path, over: Boolean(hit || fallback) };
  }

  // Keeping the pane scrolling under a still pointer also re-targets what's beneath it.
  const tick = () => {
    frame = requestAnimationFrame(tick);
    if (autoScrollFrame(pointer.x, pointer.y)) {
      const { v, path, over } = evaluate();
      publish(v, path, over);
    }
  };

  const listen = getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type === "leave") return reset();
    // Tauri reports physical pixels; DOM hit testing uses logical pixels.
    pointer = { x: payload.position.x / devicePixelRatio, y: payload.position.y / devicePixelRatio };
    if (payload.type === "enter") {
      folders.folders.clear();
      paths = payload.paths;
      folders.probe(paths);
      spring.reset();
      if (!frame) frame = requestAnimationFrame(tick);
    }
    const { v, target, path, over } = evaluate();
    if (payload.type === "drop") {
      const native = internalNative(payload.paths);
      reset();
      if (native) nativeSession = null;
      if (target) void perform(v, target);
      return;
    }
    publish(v, path, over);
  });
  return listen.then((unlisten) => () => {
    reset();
    unlisten();
  });
}

async function perform(v: Verdict, target: string) {
  switch (v.kind) {
    case "pin":
      return pinFolders(v.paths);
    case "terminal":
      window.dispatchEvent(new CustomEvent<string[]>("ponder:terminal-insert", { detail: v.paths }));
      return;
    case "tag": {
      const name = v.tag!;
      if ((await attempt(() => api.setTag(v.paths, name, true))) === undefined) return;
      toast(`Tagged ${v.paths.length} item${v.paths.length === 1 ? "" : "s"} “${name}”`);
      return void reload();
    }
    case "trash":
      // The same journaled path as ⌘⌫, so Put Back and undo work the same way.
      return void trashPaths(v.paths);
    case "transfer": {
      const done = await transfer(v.paths, target, v.move ?? false);
      if (!done) return;
      const n = done.created.length;
      if (!done.cancelled && !done.error && n) {
        toast(`${v.move ? "Moved" : "Copied"} ${n} item${n === 1 ? "" : "s"} to ${basename(target) || target}`);
      }
      await reload();
      if (samePath(target, useListing.getState().path)) useStore.getState().select(done.created);
      return;
    }
    case "reject":
      return;
  }
}

async function pinFolders(paths: string[]) {
  if (!paths.length) return toast("Only folders can be pinned");
  // Read after any awaits: toggling an already-pinned folder would unpin it.
  const { pinned, togglePin } = useStore.getState();
  paths.filter((p) => !pinned.includes(p)).forEach(togglePin);
}

/** Folder currently highlighted as the drop target. */
export const useDropTarget = () => useDrag((s) => s?.target ?? null);
