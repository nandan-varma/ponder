import { expect, it } from "vitest";
import { panelKeyEvent, rangeTo } from "./keyboard";
import { matches } from "./keys";

it("replays Quick Look panel keys as matching keydowns", () => {
  const k = { shift: false, meta: false, alt: false, ctrl: false };
  expect(panelKeyEvent({ ...k, key: "ArrowDown" }).key).toBe("ArrowDown");
  expect(matches(panelKeyEvent({ ...k, key: " " }), "space")).toBe(true);
  expect(matches(panelKeyEvent({ ...k, key: "c", meta: true, alt: true }), "alt+mod+c")).toBe(true);
});

it("extends a range from the anchor with the cursor last, or refuses a missing anchor", () => {
  const entries = ["/a", "/b", "/c", "/d"].map((path) => ({ path }));
  expect(rangeTo(entries, "/b", "/d")).toEqual(["/b", "/c", "/d"]);
  expect(rangeTo(entries, "/c", "/a")).toEqual(["/b", "/c", "/a"]);
  expect(rangeTo(entries, "/gone", "/a")).toBeNull();
  expect(rangeTo(entries, null, "/a")).toBeNull();
});
