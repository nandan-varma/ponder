import { describe, expect, it } from "vitest";
import { command, commands, openSelection } from "./commands";
import { useListing } from "./listing";
import { useStore } from "./store";

describe("commands", () => {
  it("never bind one shortcut twice", () => {
    const keys = commands.flatMap((c) => [c.shortcut, ...(c.alt ?? [])]).filter(Boolean);
    expect(keys.length).toBe(new Set(keys).size);
  });
});

describe("folder-scoped commands", () => {
  it("are disabled in a virtual view and enabled in a real folder", () => {
    useStore.setState({ selection: [] });
    useListing.setState({ path: "ponder://tag/Red", entries: [] });
    for (const id of ["go.up", "go.pin", "file.duplicate", "file.compress", "file.info", "open.editor", "open.terminal", "open.finder"]) {
      expect(command(id).enabled?.(), id).toBe(false);
    }
    useListing.setState({ path: "/d", entries: [] });
    for (const id of ["go.up", "go.pin", "file.info", "open.editor", "open.terminal", "open.finder"]) {
      expect(command(id).enabled?.(), id).toBe(true);
    }
  });
});

describe("openSelection", () => {
  const dir = (name: string) => ({ name, path: `/d/${name}`, kind: "dir", targetKind: "dir", size: 0, modified: 0, created: 0, hidden: false }) as const;
  const setup = (selection: string[]) => {
    useStore.setState({ tabs: [{ id: "t", path: "/d", back: [], forward: [] }], activeId: "t" });
    useListing.setState({ path: "/d", entries: [dir("a"), dir("b")] });
    useStore.getState().select(selection);
  };

  it("navigates into a single folder", () => {
    setup(["/d/a"]);
    openSelection();
    expect(useStore.getState().tabs.map((t) => t.path)).toEqual(["/d/a"]);
  });

  it("opens several folders in new tabs and leaves the current one alone", () => {
    setup(["/d/a", "/d/b"]);
    openSelection();
    expect(useStore.getState().tabs.map((t) => t.path)).toEqual(["/d", "/d/a", "/d/b"]);
  });
});
