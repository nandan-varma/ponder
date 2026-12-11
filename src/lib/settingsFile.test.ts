import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/plugin-fs", () => ({}));
import { parse, serialize } from "./settingsFile";
import { SETTINGS_KEYS, useStore } from "./store";

describe("settings file", () => {
  it("writes every setting in a stable order and nothing else", () => {
    const json = JSON.parse(serialize(useStore.getState()));
    expect(Object.keys(json)).toEqual([...SETTINGS_KEYS]);
    expect(json.tabs).toBeUndefined();
  });

  it("fills settings added after a file was written", () => {
    expect(parse("{}")).toMatchObject({ autoUpdate: true, springLoad: true, sizeUnits: "decimal" });
  });

  it("keeps valid edits and falls back on bad values and unknown keys", () => {
    const s = parse(JSON.stringify({ accentHue: 145, density: "huge", confirmTrash: true, bogus: 1 }));
    expect(s.accentHue).toBe(145);
    expect(s.density).toBe(useStore.getState().density);
    expect(s.confirmTrash).toBe(true);
    expect("bogus" in s).toBe(false);
  });
});
