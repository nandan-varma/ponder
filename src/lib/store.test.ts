import { afterEach, describe, expect, test, vi } from "vitest";
import { childToward, coalescedStorage, FONT_SIZE, isVirtual, pathLabel, tagName, tagPath, PREVIEW_WIDTH, rowHeight, resizedWidth, sanitize, SIDEBAR_WIDTH, useStore } from "./store";

afterEach(() => vi.useRealTimers());

test("coalesces bursts of writes into the last value", () => {
  vi.useFakeTimers();
  const setItem = vi.fn();
  const s = coalescedStorage<number>(() => ({ setItem, getItem: () => null, removeItem() {} }) as unknown as Storage);
  for (let i = 0; i < 5; i++) s.setItem("k", { state: i, version: 0 });
  expect(setItem).not.toHaveBeenCalled();
  vi.advanceTimersByTime(250);
  expect(setItem).toHaveBeenCalledOnce();
  expect(setItem).toHaveBeenCalledWith("k", JSON.stringify({ state: 4, version: 0 }));
});

test("flush writes immediately and only once", () => {
  vi.useFakeTimers();
  const setItem = vi.fn();
  const s = coalescedStorage<number>(() => ({ setItem, getItem: () => null, removeItem() {} }) as unknown as Storage);
  s.setItem("k", { state: 1, version: 0 });
  s.flush();
  vi.advanceTimersByTime(250);
  expect(setItem).toHaveBeenCalledOnce();
});

test("path labels decode tags and name pseudo-paths", () => {
  expect(pathLabel(tagPath("My Tag"), "/Users/a")).toBe("My Tag");
  expect(pathLabel("ponder://settings", "/Users/a")).toBe("Settings");
  expect(pathLabel("/Users/a", "/Users/a")).toBe("Home");
  expect(pathLabel("/Users/a/dev", "/Users/a")).toBe("dev");
  expect(pathLabel("/", "/Users/a")).toBe("/");
});

describe("tabs", () => {
  const paths = () => useStore.getState().tabs.map((t) => t.path);
  const reset = (...ps: string[]) => {
    const tabs = ps.map((path, i) => ({ id: String(i), path, back: [], forward: [] }));
    useStore.setState({ tabs, activeId: "0", closedTabs: [], selection: ["x"] });
  };

  test("closing a background tab keeps the active tab and selection", () => {
    reset("/a", "/b");
    useStore.getState().closeTab("1");
    expect(paths()).toEqual(["/a"]);
    expect(useStore.getState().selection).toEqual(["x"]);
  });

  test("reopen restores the most recently closed tab", () => {
    reset("/a", "/b", "/c");
    useStore.getState().closeTab("1");
    useStore.getState().closeTab("2");
    useStore.getState().reopenTab();
    expect(paths()).toEqual(["/a", "/c"]);
    expect(useStore.getState().activeId).toBe("2");
    useStore.getState().reopenTab();
    expect(paths()).toEqual(["/a", "/c", "/b"]);
  });

  test("close others and close to the right", () => {
    reset("/a", "/b", "/c", "/d");
    useStore.getState().closeOtherTabs("1", true);
    expect(paths()).toEqual(["/a", "/b"]);
    useStore.setState({ activeId: "0" });
    useStore.getState().closeOtherTabs("1");
    expect(paths()).toEqual(["/b"]);
    expect(useStore.getState().activeId).toBe("1");
  });

  test("duplicate inserts after the source and activates it", () => {
    reset("/a", "/b");
    useStore.getState().duplicateTab("0");
    expect(paths()).toEqual(["/a", "/a", "/b"]);
    expect(useStore.getState().activeId).toBe(useStore.getState().tabs[1]!.id);
  });

  test("move reorders", () => {
    reset("/a", "/b", "/c");
    useStore.getState().moveTab("0", 2);
    expect(paths()).toEqual(["/b", "/c", "/a"]);
  });

  test("navigating to the current path only moves the selection", () => {
    reset("/a");
    useStore.getState().navigate("/a", "/a/b");
    expect(useStore.getState().tabs[0]).toMatchObject({ path: "/a", back: [], forward: [] });
    expect(useStore.getState().selection).toEqual(["/a/b"]);
    useStore.getState().navigate("/a");
    expect(useStore.getState().selection).toEqual(["/a/b"]);
  });

  test("go jumps several history entries", () => {
    reset("/");
    const { navigate, go } = useStore.getState();
    navigate("/a");
    navigate("/a/b");
    navigate("/c");
    go(-3);
    expect(useStore.getState().tabs[0]).toMatchObject({ path: "/", back: [], forward: ["/a", "/a/b", "/c"] });
    expect(useStore.getState().selection).toEqual(["/c"]);
    go(2);
    expect(useStore.getState().tabs[0]).toMatchObject({ path: "/a/b", back: ["/", "/a"], forward: ["/c"] });
    go(-1);
    // Coming out of a subfolder reselects it.
    expect(useStore.getState().selection).toEqual(["/a/b"]);
    go(5);
    expect(useStore.getState().tabs[0]!.path).toBe("/a");
  });
});

test("sanitize drops unknown columns and sort keys and clamps widths", () => {
  const d = useStore.getState();
  const s = sanitize(
    { columns: ["size", "bogus", "size"], columnWidths: { size: 90, bogus: 1 }, sort: { key: "nope", asc: true }, sidebarWidth: 9999 },
    d,
  );
  expect(s.columns).toEqual(["size"]);
  expect(s.columnWidths).toEqual({ size: 90 });
  expect(s.sort).toEqual(d.sort);
  expect(s.sidebarWidth).toBe(SIDEBAR_WIDTH.max);
  expect(s.previewWidth).toBe(d.previewWidth);
});

test("sanitize keeps only persisted fields of the right shape", () => {
  const d = useStore.getState();
  const s = sanitize(
    {
      navigate: "boom",
      selection: ["/x"],
      appearance: "purple",
      columnWidths: { size: 1e9 },
      tabs: [{ id: "a", path: "/a", back: ["/z"] }, { path: 3 }],
      activeId: "gone",
      pinned: ["/p", 4],
      showHidden: "yes",
    },
    d,
  );
  expect(s).not.toHaveProperty("navigate");
  expect(s).not.toHaveProperty("selection");
  expect(s).not.toHaveProperty("showHidden");
  expect(s.appearance).toBe(d.appearance);
  expect(s.columnWidths).toEqual({ size: 600 });
  expect(s.tabs).toEqual([{ id: "a", path: "/a", back: [], forward: [] }]);
  expect(s.activeId).toBe("a");
  expect(s.pinned).toEqual(["/p"]);
});

test("skips writes when no persisted field changed", () => {
  vi.useFakeTimers();
  const setItem = vi.fn();
  const s = coalescedStorage<{ a: number }>(() => ({ setItem, getItem: () => null, removeItem() {} }) as unknown as Storage);
  s.setItem("k", { state: { a: 1 }, version: 0 });
  vi.advanceTimersByTime(250);
  s.setItem("k", { state: { a: 1 }, version: 0 });
  vi.advanceTimersByTime(250);
  expect(setItem).toHaveBeenCalledOnce();
});

test("sanitize rejects null objects and malformed visits", () => {
  const d = useStore.getState();
  expect(sanitize({ visits: null }, d).visits).toEqual({});
  expect(sanitize({ visits: { "/a": { count: 2, last: 5 }, "/b": "y", "/c": null } }, d).visits).toEqual({ "/a": { count: 2, last: 5 } });
});

test("every persisted field survives sanitize", () => {
  const state = useStore.getState();
  const persisted = useStore.persist.getOptions().partialize!(state) as object;
  expect(Object.keys(sanitize(persisted, state)).sort()).toEqual(expect.arrayContaining(Object.keys(persisted).sort()));
});

test("dragging a clamped pane keeps the stored preference unless shrunk", () => {
  // Stored 400, shown 300 in a narrow window.
  expect(resizedWidth(400, 300, 20, PREVIEW_WIDTH)).toBe(400);
  expect(resizedWidth(400, 300, -20, PREVIEW_WIDTH)).toBe(280);
  expect(resizedWidth(300, 300, 50, PREVIEW_WIDTH)).toBe(350);
});

test("sanitize validates size units and drops mistyped booleans", () => {
  const d = useStore.getState();
  expect(sanitize({ sizeUnits: "binary", autoUpdate: false, springLoad: false }, d)).toMatchObject({ sizeUnits: "binary", autoUpdate: false, springLoad: false });
  const bad = sanitize({ sizeUnits: "huge", autoUpdate: "yes", springLoad: 1 }, d);
  expect(bad.sizeUnits).toBe(d.sizeUnits);
  expect(bad).not.toHaveProperty("autoUpdate");
  expect(bad).not.toHaveProperty("springLoad");
});

test("sanitize defaults density and text size for older storage and bounds bad values", () => {
  const d = useStore.getState();
  expect(sanitize({}, d)).toMatchObject({ density: "comfortable", fontSize: 13 });
  expect(sanitize({ density: "tiny", fontSize: 99 }, d)).toMatchObject({ density: "comfortable", fontSize: FONT_SIZE.max });
  expect(sanitize({ density: "compact", fontSize: 11.6 }, d)).toMatchObject({ density: "compact", fontSize: 11.5 });
});

test("row height follows density and scales with text size", () => {
  expect(rowHeight("comfortable", 13)).toBe(28);
  expect(rowHeight("compact", 13)).toBe(24);
  expect(rowHeight("compact", 16)).toBe(30);
});


test("childToward finds the child on the way to a descendant", () => {
  expect(childToward("/a", "/a/b/c")).toBe("/a/b");
  expect(childToward("/", "/a/b")).toBe("/a");
  expect(childToward("/a", "/a")).toBeUndefined();
  expect(childToward("/a", "/ab/c")).toBeUndefined();
});

test("tag pseudo-paths round-trip any name and are virtual", () => {
  const p = tagPath("Work / 100%");
  expect(tagName(p)).toBe("Work / 100%");
  expect(isVirtual(p)).toBe(true);
  expect(tagName("/Users/me")).toBeUndefined();
  expect(isVirtual("/Users/me")).toBe(false);
});
