/**
 * Shortcuts are written like `mod+shift+n`, `space`, `alt+mod+c`. `mod` is ⌘.
 * Matching uses `event.key` for printable keys and is case-insensitive.
 */
export function matches(e: KeyboardEvent, shortcut: string) {
  const parts = shortcut.toLowerCase().split("+");
  const key = parts.pop()!;
  const want = { meta: parts.includes("mod"), shift: parts.includes("shift"), alt: parts.includes("alt"), ctrl: parts.includes("ctrl") };
  if (e.metaKey !== want.meta || e.shiftKey !== want.shift || e.altKey !== want.alt || e.ctrlKey !== want.ctrl) {
    return false;
  }
  return normalize(e) === key;
}

const NAMED: Record<string, string> = {
  " ": "space",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
  escape: "esc",
};

function normalize(e: KeyboardEvent) {
  // With ⌥ held, e.key is the composed character (⌥C → "ç"); fall back to the physical key.
  if (e.altKey && /^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase();
  if (e.code === "Period") return ".";
  if (e.code === "Backquote") return "`";
  if (e.code === "Equal") return "=";
  if (e.code === "Slash") return "/";
  if (e.code === "BracketLeft") return "[";
  if (e.code === "BracketRight") return "]";
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5);
  const k = e.key.toLowerCase();
  return NAMED[k] ?? k;
}

const GLYPHS: Record<string, string> = {
  mod: "⌘", shift: "⇧", alt: "⌥", ctrl: "⌃", up: "↑", down: "↓", left: "←", right: "→",
  backspace: "⌫", enter: "↩", esc: "esc", space: "Space", tab: "⇥",
};

/** `alt+mod+c` → `⌥⌘C`. */
export const glyphs = (shortcut: string) =>
  shortcut
    .split("+")
    .map((p) => GLYPHS[p] ?? p.toUpperCase())
    .join("");
