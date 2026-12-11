import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import type { Entry, PanelKey } from "./api";
import { commands, quickLook, runFromMenu, runFromKey, type Command } from "./commands";
import { dragActive } from "./dnd";
import { matches } from "./keys";
import { useListing } from "./listing";
import { isSettings, useStore } from "./store";

function moveCursor(delta: number, extend: boolean) {
  const { entries } = useListing.getState();
  if (!entries.length) return;
  const { selection, anchor, select } = useStore.getState();
  const cursor = selection.at(-1);
  const i = entries.findIndex((e) => e.path === cursor);
  const next = i < 0 ? (delta > 0 ? 0 : entries.length - 1) : Math.max(0, Math.min(entries.length - 1, i + delta));
  const target = entries[next]!.path;
  const range = extend ? rangeTo(entries, anchor, target) : null;
  if (!range) return select([target], target);
  select(range, anchor);
}

/**
 * Paths from `anchor` to `target` in listing order, `target` last so further extension
 * continues from it; null when the anchor isn't listed (filtered out, deleted, other folder).
 */
export function rangeTo(entries: Pick<Entry, "path">[], anchor: string | null, target: string) {
  const a = entries.findIndex((e) => e.path === anchor);
  const b = entries.findIndex((e) => e.path === target);
  if (a < 0 || b < 0) return null;
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return [...entries.slice(lo, hi + 1).map((e) => e.path).filter((p) => p !== target), target];
}

function jumpTo(edge: "start" | "end") {
  const { entries } = useListing.getState();
  const e = edge === "start" ? entries[0] : entries.at(-1);
  if (e) useStore.getState().select([e.path]);
}

let typed = "";
let typedAt = 0;

/** Finder's type-to-select: typing a name prefix selects the first match. */
function typeSelect(char: string) {
  const now = performance.now();
  typed = now - typedAt > 900 ? char : typed + char;
  typedAt = now;
  const q = typed.toLowerCase();
  const hit = useListing.getState().entries.find((e) => e.name.toLowerCase().startsWith(q));
  if (hit) useStore.getState().select([hit.path]);
}

export type { PanelKey };

/** A key the Quick Look panel forwarded, as the keydown the webview would have seen. */
export function panelKeyEvent(k: PanelKey) {
  const code = /^[a-z]$/i.test(k.key)
    ? `Key${k.key.toUpperCase()}`
    : /^\d$/.test(k.key)
      ? `Digit${k.key}`
      : k.key === " "
        ? "Space"
        : k.key;
  return new KeyboardEvent("keydown", {
    key: k.key,
    code,
    shiftKey: k.shift,
    metaKey: k.meta,
    altKey: k.alt,
    ctrlKey: k.ctrl,
    cancelable: true,
  });
}

/** An in-app modal sheet (Settings, file dialogs) owns the keyboard. */
export const modalOpen = () => document.querySelector("dialog[open]") !== null;

export const isEditable = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.closest("input, textarea, .xterm") !== null);

/** Focus is on a control that activates itself on Space or Enter; the webview should handle the key. */
const isActivatable = (t: EventTarget | null) =>
  t instanceof HTMLElement && t.closest('button, a[href], [role="button"], [role="tab"]') !== null;

/** The Settings tab has no files: only app and window commands apply there. */
export const settingsActive = () => {
  const s = useStore.getState();
  return isSettings(s.tabs.find((t) => t.id === s.activeId)?.path);
};
export const blockedInSettings = (c: Command) => settingsActive() && c.group !== "App" && c.group !== "Window";

export function useKeyboard() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useStore.getState();
      // A file drag owns the keyboard (Esc is handled, and cancelled, by the drag itself).
      if (dragActive() || e.isComposing || isEditable(e.target) || modalOpen()) return;

      const cmd = commands.find((c) => [c.shortcut, ...(c.alt ?? [])].some((k) => k && matches(e, k)));
      // Space and Enter belong to a focused button or link, not to the file list.
      const activates = (e.key === " " || e.key === "Enter") && isActivatable(e.target);
      if (cmd && !activates && !blockedInSettings(cmd)) {
        e.preventDefault();
        return runFromKey(cmd);
      }
      if (settingsActive()) return;

      const cols = s.view === "grid" ? s.gridColumns : 1;
      const nav: Record<string, () => void> = {
        ArrowDown: () => moveCursor(cols, e.shiftKey),
        ArrowUp: () => moveCursor(-cols, e.shiftKey),
        ArrowRight: () => cols > 1 && moveCursor(1, e.shiftKey),
        ArrowLeft: () => cols > 1 && moveCursor(-1, e.shiftKey),
        Home: () => jumpTo("start"),
        End: () => jumpTo("end"),
        Escape: () => (s.filter ? s.set({ filter: "" }) : s.cut ? s.set({ cut: null }) : s.select([])),
      };
      if (!e.metaKey && !e.ctrlKey && nav[e.key]) {
        e.preventDefault();
        return nav[e.key]!();
      }
      // Type-to-select would steal keystrokes from a rename in progress (its field keeps focus,
      // but a click on the row leaves the field mounted and unfocused for a moment).
      if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && !s.renaming) {
        e.preventDefault();
        typeSelect(e.key);
      }
    };
    window.addEventListener("keydown", onKey);

    // The Quick Look panel is key while open; it hands back keys it doesn't use
    // (arrows, space, esc…) so they drive the file list as usual.
    const unPanel = listen<PanelKey>("quicklook-key", ({ payload }) => onKey(panelKeyEvent(payload)));

    // Edit ▸ Cut/Copy/Paste are native items: in text fields they edit text,
    // elsewhere the webview raises these events and they act on files. A text
    // selection (such as a snippet in the preview) is left alone.
    const clip = (id: string) => (e: ClipboardEvent) => {
      if (isEditable(e.target)) return;
      if ((id === "edit.copy" || id === "edit.cut") && !(window.getSelection()?.isCollapsed ?? true)) return;
      e.preventDefault();
      runFromMenu(id);
    };
    const clipboard = { copy: clip("edit.copy"), cut: clip("edit.cut"), paste: clip("edit.paste") };
    for (const [type, fn] of Object.entries(clipboard)) document.addEventListener(type, fn as EventListener);

    // Keep an open Quick Look panel in step with the selection.
    const unsub = useStore.subscribe((s, prev) => {
      if (s.selection !== prev.selection) void quickLook("update");
    });
    return () => {
      window.removeEventListener("keydown", onKey);
      void unPanel.then((f) => f());
      for (const [type, fn] of Object.entries(clipboard)) document.removeEventListener(type, fn as EventListener);
      unsub();
    };
  }, []);
}
