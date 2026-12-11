import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "./api";
import { rowHeight, useStore } from "./store";
import { ignore } from "./log";

/** Applies appearance settings to the window and CSS. */
export function useAppearance() {
  const appearance = useStore((s) => s.appearance);
  const blur = useStore((s) => s.blur);
  const tint = useStore((s) => s.tint);
  useEffect(() => void getCurrentWindow().setTheme(appearance === "system" ? null : appearance).catch(ignore("set theme")), [appearance]);
  useEffect(() => void api.setGlassBlur(blur).catch(ignore("glass blur")), [blur]);
  const density = useStore((s) => s.density);
  const fontSize = useStore((s) => s.fontSize);
  useEffect(() => document.documentElement.style.setProperty("--tint", String(tint)), [tint]);
  const accentHue = useStore((s) => s.accentHue);
  useEffect(() => document.documentElement.style.setProperty("--accent-hue", String(accentHue)), [accentHue]);
  const surfaceHue = useStore((s) => s.surfaceHue);
  const surfaceSat = useStore((s) => s.surfaceSat);
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty("--hue", String(surfaceHue));
    root.setProperty("--sat", `${surfaceSat}%`);
  }, [surfaceHue, surfaceSat]);
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty("--ui-scale", String(fontSize / 13));
    root.setProperty("--row-h", `${rowHeight(density, fontSize)}px`);
  }, [density, fontSize]);
}
