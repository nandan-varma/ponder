import { describe, expect, it } from "vitest";
import { clampWidth, COLUMNS, fitWidth, gridTemplate, NAME_MIN, toggleColumn } from "./columns";

describe("columns", () => {
  it("clamps widths to the column minimum and a max", () => {
    expect(clampWidth("size", 1)).toBe(COLUMNS.size.min);
    expect(clampWidth("size", 10_000)).toBe(600);
    expect(clampWidth("size", 99.6)).toBe(100);
  });
  it("fits the widest text including the label", () => {
    const len = (s: string) => s.length * 10;
    expect(fitWidth("kind", ["ab", "abcdefghijklmn"], len)).toBe(160);
    expect(fitWidth("git", [], len)).toBe(50);
  });
  it("builds a grid template with Name flexible", () => {
    expect(gridTemplate(["size", "modified"], { size: 90 })).toBe(`minmax(${NAME_MIN}px,1fr) 90px ${COLUMNS.modified.width}px`);
  });
  it("toggles columns keeping order", () => {
    expect(toggleColumn(["modified", "size"], "modified")).toEqual(["size"]);
    expect(toggleColumn(["size"], "kind")).toEqual(["size", "kind"]);
  });
});
