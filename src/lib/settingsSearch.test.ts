import { describe, expect, it } from "vitest";
import { matchingPages } from "./settingsSearch";

const pages = [
  { id: "files", label: "Files", terms: "hidden files size units" },
  { id: "about", label: "About & help", terms: "version updates" },
  { id: "appearance", label: "Appearance", terms: "theme accent" },
];

describe("matchingPages", () => {
  it("returns every page for an empty query", () => {
    expect(matchingPages(pages, "  ")).toEqual(pages);
  });

  it("matches labels and terms, requiring every word", () => {
    expect(matchingPages(pages, "about").map((p) => p.id)).toEqual(["about"]);
    expect(matchingPages(pages, "size units").map((p) => p.id)).toEqual(["files"]);
    expect(matchingPages(pages, "files units").map((p) => p.id)).toEqual(["files"]);
    expect(matchingPages(pages, "size theme")).toEqual([]);
  });

  it("ignores case and missing pages", () => {
    expect(matchingPages(pages, "APPEARANCE").map((p) => p.id)).toEqual(["appearance"]);
    expect(matchingPages(pages, "nonsense")).toEqual([]);
  });
});
