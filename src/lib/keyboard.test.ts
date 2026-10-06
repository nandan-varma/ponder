import { expect, it } from "vitest";
import { panelKeyEvent } from "./keyboard";
import { matches } from "./keys";

it("replays Quick Look panel keys as matching keydowns", () => {
  const k = { shift: false, meta: false, alt: false, ctrl: false };
  expect(panelKeyEvent({ ...k, key: "ArrowDown" }).key).toBe("ArrowDown");
  expect(matches(panelKeyEvent({ ...k, key: " " }), "space")).toBe(true);
  expect(matches(panelKeyEvent({ ...k, key: "c", meta: true, alt: true }), "alt+mod+c")).toBe(true);
});
