import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api } from "./api";
import { useStore } from "./store";

/** Applies appearance settings to the window and CSS. */
export function useAppearance() {
  const appearance = useStore((s) => s.appearance);
  const blur = useStore((s) => s.blur);
  const tint = useStore((s) => s.tint);
  useEffect(() => void getCurrentWindow().setTheme(appearance === "system" ? null : appearance), [appearance]);
  useEffect(() => void api.setGlassBlur(blur).catch(() => {}), [blur]);
  useEffect(() => document.documentElement.style.setProperty("--tint", String(tint)), [tint]);
}
