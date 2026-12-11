import { describe, expect, it } from "vitest";
import {
  actionLabel,
  isTrashPath,
  operation,
  PIN_ZONE,
  targetAt,
  TERMINAL_ZONE,
  transferable,
  verdict,
  type DragOptions,
} from "./dropTarget";
import { SETTINGS, tagPath } from "./store";

const options = (over: Partial<DragOptions> = {}): DragOptions => ({
  folders: new Set(),
  alt: false,
  meta: false,
  crossVolume: false,
  ...over,
});

/** A stack of elements as `elementsFromPoint` would return it, topmost first. */
const stack = (...elements: Element[]) =>
  Object.defineProperty(document, "elementsFromPoint", { configurable: true, value: () => elements });
const element = (drop: string, extra: Record<string, string> = {}) => {
  const el = document.createElement("div");
  el.dataset.drop = drop;
  Object.assign(el.dataset, extra);
  return el;
};

describe("targetAt", () => {
  it("resolves the innermost drop target, and whether it spring-loads", () => {
    const row = element("/work", { dropTab: "tab-2", dropSpring: "1" });
    const label = document.createElement("span");
    row.append(label);
    stack(label, row);
    expect(targetAt(10, 20)).toEqual({ path: "/work", tabId: "tab-2", spring: true });
  });

  it("sees through a toast or popover stacked above the target", () => {
    const toast = document.createElement("div");
    const row = element("/work");
    stack(toast, row);
    expect(targetAt(10, 20)?.path).toBe("/work");
  });

  it("never treats an application bundle as a destination", () => {
    stack(element("/Applications/Thing.app"));
    expect(targetAt(10, 20)).toBeNull();
  });

  it("reports no target over empty space", () => {
    stack(document.createElement("div"));
    expect(targetAt(10, 20)).toBeNull();
  });
});

describe("transferable", () => {
  it("filters self, descendants, and the folder the items already live in", () => {
    const paths = ["/home/a", "/other/b"];
    expect(transferable(paths, "/home")).toEqual(["/other/b"]);
    expect(transferable(["/home/a"], "/home/a")).toEqual([]);
    expect(transferable(["/home/a"], "/home/a/sub")).toEqual([]);
  });

  it("compares case-insensitively, like the default volume", () => {
    expect(transferable(["/Home/A"], "/home/a")).toEqual([]);
    expect(verdict(["/Home/A"], "/home/a", options())).toEqual({ kind: "reject", paths: [] });
  });
});

describe("operation", () => {
  it("moves on the same volume and copies across volumes", () => {
    expect(operation({ alt: false, meta: false }, false)).toBe("move");
    expect(operation({ alt: false, meta: false }, true)).toBe("copy");
  });

  it("lets ⌥ force a copy and ⌘ force a move", () => {
    expect(operation({ alt: true, meta: false }, false)).toBe("copy");
    expect(operation({ alt: false, meta: true }, true)).toBe("move");
    expect(operation({ alt: true, meta: true }, true)).toBe("copy");
  });
});

describe("verdict", () => {
  it("moves into a folder on the same volume, copies across volumes", () => {
    const paths = ["/a/x", "/a/y"];
    expect(verdict(paths, "/b", options())).toMatchObject({ kind: "transfer", paths, move: true });
    expect(verdict(paths, "/b", options({ crossVolume: true }))).toMatchObject({ move: false });
  });

  it("keeps only the items that can actually go", () => {
    expect(verdict(["/a/x", "/b/x"], "/b", options()).paths).toEqual(["/a/x"]);
    expect(verdict(["/b/x"], "/b", options()).kind).toBe("reject");
  });

  it("rejects a multi-selection dropped on one of its own members", () => {
    expect(verdict(["/a/x", "/a/folder"], "/a/folder", options())).toEqual({ kind: "reject", paths: [] });
  });

  it("tags any items, without asking the volume", () => {
    const v = verdict(["/a/x"], tagPath("Work / Red"), options({ crossVolume: true }));
    expect(v).toEqual({ kind: "tag", tag: "Work / Red", paths: ["/a/x"] });
    expect(actionLabel(v, tagPath("Work / Red"))).toEqual({ text: "Tag “Work / Red”", ok: true });
  });

  it("trashes on any .Trash folder and leaves already-trashed items alone", () => {
    const v = verdict(["/a/x", "/home/.Trash/y"], "/home/.Trash", options());
    expect(v).toEqual({ kind: "trash", paths: ["/a/x"] });
    expect(actionLabel(v, "/home/.Trash").text).toBe("Move to Trash");
    expect(verdict(["/home/.Trash/y"], "/home/.Trash", options()).kind).toBe("reject");
  });

  it("pins only folders", () => {
    expect(verdict(["/a/x"], PIN_ZONE, options()).kind).toBe("reject");
    expect(verdict(["/a/dir", "/a/x"], PIN_ZONE, options({ folders: new Set(["/a/dir"]) }))).toEqual({
      kind: "pin",
      paths: ["/a/dir"],
    });
    expect(actionLabel({ kind: "pin", paths: ["/a/dir"] }, PIN_ZONE).text).toBe("Pin");
  });

  it("inserts paths on the terminal and rejects virtual destinations", () => {
    expect(verdict(["/a/x"], TERMINAL_ZONE, options())).toEqual({ kind: "terminal", paths: ["/a/x"] });
    expect(verdict(["/a/x"], SETTINGS, options()).kind).toBe("reject");
    expect(verdict([], tagPath("Red"), options()).kind).toBe("reject");
  });

  it("labels the action, naming Home and rejecting with a reason", () => {
    expect(actionLabel({ kind: "transfer", paths: ["/a/x"], move: true }, "/Users/me", "/Users/me").text).toBe("Move to Home");
    expect(actionLabel({ kind: "transfer", paths: ["/a/x"], move: false }, "/b").text).toBe("Copy to b");
    expect(actionLabel({ kind: "reject", paths: [] }, "/b")).toEqual({ text: "Can’t drop here", ok: false });
  });
});

describe("trash paths", () => {
  it("recognises any .Trash folder", () => {
    expect(isTrashPath("/Users/me/.Trash")).toBe(true);
    expect(isTrashPath("/Volumes/Backup/.Trash/thing")).toBe(true);
    expect(isTrashPath("/Users/me/Trash")).toBe(false);
    expect(isTrashPath("/Users/me/.Trashcan")).toBe(false);
  });
});
