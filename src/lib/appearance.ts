import { rowHeight, useStore, type Appearance, type Density, type View } from "./store";

/**
 * The appearance-affecting settings in localStorage, so `public/appearance.js` can set the
 * CSS variables before the app's modules load and the first frame is already at the user's
 * text size, density and tone. `settings.json` stays the source of truth: this is a
 * mirror, rewritten whenever the settings are applied and reconciled when the file lands.
 */
export const APPEARANCE_KEY = "ponder.appearance";

export interface AppearanceMirror {
  fontSize: number;
  density: Density;
  tint: number;
  accentHue: number;
  surfaceHue: number;
  surfaceSat: number;
  appearance: Appearance;
  /** Not drawn by the inline script, but the first listing must open in the right view. */
  defaultView: View;
}

const NUMBERS = ["fontSize", "tint", "accentHue", "surfaceHue", "surfaceSat"] as const;
const oneOf = <T extends string>(v: unknown, options: readonly T[]): T | undefined =>
  options.includes(v as T) ? (v as T) : undefined;

/** Valid mirrored settings from parsed JSON; unknown keys and bad values are dropped. */
export function parseAppearance(raw: unknown): Partial<AppearanceMirror> {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const out: Partial<AppearanceMirror> = {};
  for (const k of NUMBERS) if (typeof p[k] === "number" && Number.isFinite(p[k])) Object.assign(out, { [k]: p[k] });
  out.density = oneOf(p.density, ["compact", "comfortable"] as const);
  out.appearance = oneOf(p.appearance, ["system", "light", "dark"] as const);
  out.defaultView = oneOf(p.defaultView, ["list", "grid"] as const);
  for (const k of ["density", "appearance", "defaultView"] as const) if (out[k] === undefined) delete out[k];
  return out;
}

let written = "";

/** Keeps the mirror in step with the applied settings; writes only when something changed. */
export function mirrorAppearance(state: AppearanceMirror) {
  const json = JSON.stringify({
    fontSize: state.fontSize,
    density: state.density,
    tint: state.tint,
    accentHue: state.accentHue,
    surfaceHue: state.surfaceHue,
    surfaceSat: state.surfaceSat,
    appearance: state.appearance,
    defaultView: state.defaultView,
    // Precomputed so `appearance.js` never duplicates the row-height formula.
    rowHeight: rowHeight(state.density, state.fontSize),
  });
  if (json === written) return;
  written = json;
  try {
    localStorage.setItem(APPEARANCE_KEY, json);
  } catch {
    // Storage unavailable or full: the app still runs, the first frame just uses defaults.
  }
}

/**
 * Applies the mirror to the store before the first render, so the first frame matches
 * the settings file instead of flashing the defaults. The file reconciles it when read.
 */
export function seedAppearance() {
  let raw: unknown = null;
  try {
    raw = JSON.parse(localStorage.getItem(APPEARANCE_KEY) ?? "null");
  } catch {
    return; // unreadable mirror: defaults stand
  }
  const mirror = parseAppearance(raw);
  if (Object.keys(mirror).length) useStore.setState(mirror);
}
