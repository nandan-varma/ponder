import { describe, expect, it } from "vitest";
import { accelerator, menuAccelerator } from "./menu";

describe("menu accelerators", () => {
  it("maps shortcuts to Tauri accelerators", () => {
    expect(accelerator("alt+mod+c")).toBe("Alt+Cmd+C");
    expect(accelerator("mod+up")).toBe("Cmd+Up");
  });
  it("keeps plain keys out of the menu bar", () => {
    expect(menuAccelerator({ shortcut: "space", alt: ["mod+y"] })).toBe("Cmd+Y");
    expect(menuAccelerator({ shortcut: "f2" })).toBeUndefined();
    expect(menuAccelerator({ shortcut: "ctrl+`" })).toBe("Ctrl+`");
  });
});
