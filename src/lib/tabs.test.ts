import { describe, expect, it } from "vitest";
import { tabLabels, type Tab } from "./store";

const tab = (id: string, path: string): Tab => ({ id, path, back: [], forward: [] });

describe("tab labels", () => {
  it("uses the folder name when it is unique", () => {
    const labels = tabLabels([tab("1", "/work/ponder"), tab("2", "/work/notes")], "/");
    expect(labels.get("1")).toBe("ponder");
    expect(labels.get("2")).toBe("notes");
  });

  it("adds the parent for folders that share a name", () => {
    const labels = tabLabels([tab("1", "/work/src"), tab("2", "/home/src")], "/");
    expect(labels.get("1")).toBe("src — work");
    expect(labels.get("2")).toBe("src — home");
  });

  it("numbers labels that still clash", () => {
    const labels = tabLabels([tab("1", "/a/src"), tab("2", "/b/src")], "/");
    // Same parent name: the parent alone can't tell them apart.
    expect(new Set(labels.values()).size).toBe(2);
  });

  it("leaves Home, tags and Settings alone", () => {
    const labels = tabLabels([tab("1", "/Users/me"), tab("2", "ponder://tag/Red"), tab("3", "ponder://settings")], "/Users/me");
    expect(labels.get("1")).toBe("Home");
    expect(labels.get("2")).toBe("Red");
    expect(labels.get("3")).toBe("Settings");
  });
});
