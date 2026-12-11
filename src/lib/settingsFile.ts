import { exists, mkdir, readTextFile, watch, writeTextFile } from "@tauri-apps/plugin-fs";
import { join } from "./path";
import { sanitize, SETTINGS_KEYS, useStore } from "./store";
import { ignore } from "./log";
import { toast } from "./toast";

/**
 * User settings live in `~/.ponder/settings.json`: readable, diffable, easy to sync with dotfiles.
 * Changes in the app are written back; edits made by hand apply live.
 */
const settingsDir = (home: string) => join(home, ".ponder");
export const settingsPath = (home: string) => join(settingsDir(home), "settings.json");

type Settings = Record<(typeof SETTINGS_KEYS)[number], unknown>;

/** The settings in their file form: every key, in a stable order. */
export function serialize(state: Settings) {
  return JSON.stringify(Object.fromEntries(SETTINGS_KEYS.map((k) => [k, state[k]])), null, 2) + "\n";
}

/** Valid settings from file text; unknown keys and bad values fall back to the current ones. */
export function parse(text: string) {
  const current = useStore.getState();
  const clean = sanitize(JSON.parse(text), current);
  return Object.fromEntries(SETTINGS_KEYS.map((k) => [k, clean[k] ?? current[k]]));
}

/** Loads the file (creating it from the current settings on first run), then keeps both in sync. */
export async function syncSettingsFile(home: string) {
  const path = settingsPath(home);
  let written = "";
  const apply = async () => {
    const text = await readTextFile(path);
    if (text === written) return;
    try {
      useStore.getState().set(parse(text));
      written = serialize(useStore.getState());
    } catch (e) {
      toast(`~/.ponder/settings.json: ${String(e)}`, "error");
    }
  };

  if (await exists(path)) {
    await apply();
    // The startup read lands before the first listing renders, so the file's default view still
    // applies. Later edits (the file is live-reloaded) must not yank the view from under the user.
    useStore.getState().set({ view: useStore.getState().defaultView });
  } else await mkdir(settingsDir(home), { recursive: true });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    const text = serialize(useStore.getState());
    if (text === written) return;
    written = text;
    void writeTextFile(path, text).catch((e: unknown) => toast(String(e), "error"));
  };
  // Leaving the page mid-debounce must still write the last edit.
  const flush = () => {
    clearTimeout(timer);
    save();
  };
  window.addEventListener("pagehide", flush);
  save();
  // Sliders change settings at input rate; write once they rest. Session changes
  // (selection, listing, tabs) never need a write.
  const unsub = useStore.subscribe((s, prev) => {
    if (SETTINGS_KEYS.every((k) => s[k] === prev[k])) return;
    clearTimeout(timer);
    timer = setTimeout(save, 300);
  });
  const unwatch = await watch(path, () => void apply().catch(ignore("reload settings.json")), { delayMs: 200 });
  return () => {
    unsub();
    window.removeEventListener("pagehide", flush);
    unwatch();
  };
}
