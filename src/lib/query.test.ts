import { describe, expect, it } from "vitest";
import type { Entry } from "./api";
import { matchesFilters, parseQuery } from "./query";

const file = (name: string, size: number, daysAgo: number, dir = false): Entry => ({
  name, path: `/x/${name}`, kind: dir ? "dir" : "file", targetKind: dir ? "dir" : "file", size,
  modified: Date.now() - daysAgo * 86400_000, created: 0, hidden: false,
});

describe("parseQuery", () => {
  it("separates filters from free text", () => {
    expect(parseQuery("  report ext:.PDF,md size:>10mb modified:<7d q4 ")).toEqual({
      text: "report q4",
      filters: { exts: ["pdf", "md"], minSize: 10e6, maxAge: 7 * 86400 },
      filtered: true,
    });
  });

  it("keeps unknown or malformed tokens as text", () => {
    expect(parseQuery("http://x size:big kind:nope")).toMatchObject({ text: "http://x size:big kind:nope", filtered: false });
  });

  it("expands kinds", () => {
    expect(parseQuery("kind:folder").filters).toEqual({ dir: true });
    expect(parseQuery("kind:image").filters.exts).toContain("png");
  });
});

describe("matchesFilters", () => {
  it("applies every filter", () => {
    const f = parseQuery("ext:ts size:<1k modified:<2d").filters;
    expect(matchesFilters(file("a.ts", 10, 1), f)).toBe(true);
    expect(matchesFilters(file("a.ts", 10, 3), f)).toBe(false);
    expect(matchesFilters(file("a.ts", 5000, 1), f)).toBe(false);
    expect(matchesFilters(file("a.js", 10, 1), f)).toBe(false);
    expect(matchesFilters(file("src", 0, 0, true), parseQuery("kind:file").filters)).toBe(false);
  });
});

it("filters by Finder tag, case-insensitively", () => {
  const { filters, filtered } = parseQuery("tag:Red notes");
  expect(filtered).toBe(true);
  const base = { name: "a", path: "/a", kind: "file", targetKind: "file", size: 1, modified: 0, created: 0, hidden: false } as const;
  expect(matchesFilters({ ...base, tags: [{ name: "red", color: 6 }] }, filters)).toBe(true);
  expect(matchesFilters(base, filters)).toBe(false);
});
