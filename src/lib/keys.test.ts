import { describe, expect, it } from "vitest";
import { glyphs, matches } from "./keys";

const ev = (init: KeyboardEventInit) => new KeyboardEvent("keydown", init);

describe("matches", () => {
  it("requires exact modifiers", () => {
    expect(matches(ev({ key: "n", code: "KeyN", metaKey: true, shiftKey: true }), "mod+shift+n")).toBe(true);
    expect(matches(ev({ key: "n", code: "KeyN", metaKey: true }), "mod+shift+n")).toBe(false);
  });
  it("uses the physical key under option", () => {
    expect(matches(ev({ key: "ç", code: "KeyC", metaKey: true, altKey: true }), "alt+mod+c")).toBe(true);
  });
  it("names special keys", () => {
    expect(matches(ev({ key: " ", code: "Space" }), "space")).toBe(true);
    expect(matches(ev({ key: "ArrowUp", code: "ArrowUp", metaKey: true }), "mod+up")).toBe(true);
    expect(matches(ev({ key: "¡", code: "Digit1", metaKey: true, altKey: true, ctrlKey: true }), "ctrl+alt+mod+1")).toBe(true);
    expect(matches(ev({ key: ">", code: "Period", metaKey: true, shiftKey: true }), "mod+shift+.")).toBe(true);
  });
});

it("renders glyphs", () => {
  expect(glyphs("alt+mod+c")).toBe("⌥⌘C");
});
