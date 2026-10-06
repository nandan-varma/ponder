import { describe, expect, it } from "vitest";
import type { Entry } from "./api";
import { planRenames } from "./batchRename";

const item = (name: string, targetKind: Entry["targetKind"] = "file"): Entry => ({
  name, path: `/tmp/${name}`, kind: targetKind, targetKind, size: 0, modified: 0, created: 0, hidden: false,
});

describe("batch rename preview", () => {
  it("replaces stems and adds numbers in selection order", () => {
    const items = [item("scan-a.png"), item("scan-b.png")];
    expect(planRenames(items, items, "scan-", "photo", true, 3).map((p) => p.name)).toEqual(["photoa 3.png", "photob 4.png"]);
  });

  it("keeps folder dots and file extensions intact", () => {
    const items = [item("draft.v1", "dir"), item("draft.v1.txt")];
    expect(planRenames(items, items, "draft", "final", false, 1).map((p) => p.name)).toEqual(["final.v1", "final.v1.txt"]);
  });

  it("detects duplicates, occupied names, and unchanged names", () => {
    const items = [item("a.txt"), item("b.txt")];
    expect(planRenames(items, [...items, item("x.txt")], "a", "x", false, 1)[0]?.error).toBe("Name already exists");
    expect(planRenames(items, items, "", "", false, 1).map((p) => p.error)).toEqual(["Unchanged", "Unchanged"]);
    expect(planRenames([item("a.txt"), item("aa.txt")], [item("a.txt"), item("aa.txt")], "a", "", false, 1).map((p) => p.error)).toEqual(["Duplicate result", "Duplicate result"]);
  });
});
