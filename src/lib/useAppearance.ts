import { useEffect, useLayoutEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "./api";
import { mirrorAppearance } from "./appearance";
import { rowHeight, useStore } from "./store";
import { ignore, quiet } from "./log";

/** Applies appearance settings to the window and CSS. */
export function useAppearance() {
  const appearance = useStore((s) => s.appearance);
  const blur = useStore((s) => s.blur);
  const tint = useStore((s) => s.tint);
  const density = useStore((s) => s.density);
  const fontSize = useStore((s) => s.fontSize);
  const accentHue = useStore((s) => s.accentHue);
  const surfaceHue = useStore((s) => s.surfaceHue);
  const surfaceSat = useStore((s) => s.surfaceSat);
  const defaultView = useStore((s) => s.defaultView);

  // Start the native theme switch before the first paint, so the window doesn't open on the
  // system theme and change under the user.
  useLayoutEffect(() => void getCurrentWindow().setTheme(appearance === "system" ? null : appearance).catch(ignore("set theme")), [appearance]);
  // Native work is best-effort; api.ts already logs a failure.
  useEffect(() => void api.setGlassBlur(blur).catch(quiet), [blur]);
  // Layout, not effect: the first painted frame must already have the user's size and tone,
  // and the mirror public/appearance.js reads must be in place before the next launch paints.
  useLayoutEffect(() => {
    const root = document.documentElement.style;
    root.setProperty("--tint", String(tint));
    root.setProperty("--accent-hue", String(accentHue));
    root.setProperty("--hue", String(surfaceHue));
    root.setProperty("--sat", `${surfaceSat}%`);
    root.setProperty("--ui-scale", String(fontSize / 13));
    root.setProperty("--row-h", `${rowHeight(density, fontSize)}px`);
    mirrorAppearance({ fontSize, density, tint, accentHue, surfaceHue, surfaceSat, appearance, defaultView });
  }, [fontSize, density, tint, accentHue, surfaceHue, surfaceSat, appearance, defaultView]);
}
