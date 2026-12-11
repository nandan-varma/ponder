import { describe, expect, it } from "vitest";
import { edgeScroll, MAX_SPEED } from "./autoScroll";

describe("edgeScroll", () => {
  it("stays still away from the edges", () => {
    expect(edgeScroll(0, 400, 200)).toBe(0);
  });

  it("scrolls up near the top and down near the bottom", () => {
    expect(edgeScroll(100, 600, 100)).toBe(-MAX_SPEED);
    expect(edgeScroll(100, 600, 599)).toBe(MAX_SPEED);
  });

  it("ramps the speed with proximity", () => {
    const near = edgeScroll(100, 600, 100 + 5);
    const far = edgeScroll(100, 600, 100 + 35);
    expect(near).toBeLessThan(far);
    expect(far).toBeLessThan(0);
  });

  it("starts at the margin and never rounds down to zero inside it", () => {
    expect(edgeScroll(100, 600, 140)).toBe(0);
    expect(edgeScroll(100, 600, 139)).toBe(-1);
    expect(edgeScroll(100, 600, 561)).toBe(1);
  });
});
