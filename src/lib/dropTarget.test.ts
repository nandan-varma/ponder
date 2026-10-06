import { afterEach, describe, expect, it, vi } from "vitest";
import { accepts, PIN_ZONE, targetAt, transferable } from "./dropTarget";
import { SETTINGS, tagPath } from "./store";

afterEach(() => vi.restoreAllMocks());

describe("drop targets", () => {
  it("prefers a folder or tab over the surrounding content area", () => {
    const main = document.createElement("main");
    main.dataset.drop = "/current";
    const tab = document.createElement("div");
    tab.dataset.drop = "/other";
    tab.dataset.dropTab = "tab-2";
    const label = document.createElement("span");
    tab.append(label);
    main.append(tab);
    vi.spyOn(document, "elementFromPoint").mockReturnValue(label);
    expect(targetAt(10, 20)).toEqual({ path: "/other", tabId: "tab-2" });
    vi.mocked(document.elementFromPoint).mockReturnValue(main);
    expect(targetAt(10, 20)).toEqual({ path: "/current", tabId: undefined });
  });

  it("filters self, descendants, and existing parent destinations per source", () => {
    const paths = ["/home/a", "/other/b"];
    expect(transferable(paths, "/home")).toEqual(["/other/b"]);
    expect(accepts(["/home/a"], "/home/a/subfolder")).toBe(false);
    expect(accepts(["/home/a"], "/elsewhere")).toBe(true);
    expect(accepts(paths, PIN_ZONE)).toBe(true);
  });
});

describe("pseudo-path targets", () => {
  it("lets a tag take any items and Settings take none", () => {
    expect(accepts(["/home/a"], tagPath("Work / Red"))).toBe(true);
    expect(accepts([], tagPath("Red"))).toBe(false);
    expect(accepts(["/home/a"], SETTINGS)).toBe(false);
  });
});
