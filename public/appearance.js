// Loads before the app modules, in plain JS, so the first frame already has the user's text size,
// density and tone. The values are a mirror of ~/.ponder/settings.json, written by
// src/lib/appearance.ts; the settings file still wins once it is read.
// (A separate file, not an inline script: the app's CSP allows scripts from 'self' only.)
(() => {
  try {
    const s = JSON.parse(localStorage.getItem("ponder.appearance") || "null");
    if (!s || typeof s.fontSize !== "number") return;
    const root = document.documentElement.style;
    root.setProperty("--ui-scale", String(s.fontSize / 13));
    if (typeof s.rowHeight === "number") root.setProperty("--row-h", s.rowHeight + "px");
    if (typeof s.tint === "number") root.setProperty("--tint", String(s.tint));
    if (typeof s.accentHue === "number") root.setProperty("--accent-hue", String(s.accentHue));
    if (typeof s.surfaceHue === "number") root.setProperty("--hue", String(s.surfaceHue));
    if (typeof s.surfaceSat === "number") root.setProperty("--sat", s.surfaceSat + "%");
    if (s.appearance === "light" || s.appearance === "dark") root.colorScheme = s.appearance;
  } catch {}
})();
