import { beforeEach, describe, expect, it, vi } from "vitest";

const listDir = vi.fn();
vi.mock("./api", () => ({
  api: { listDir: (p: string) => listDir(p), gitInfo: async () => null },
  isDir: (e: { targetKind: string }) => e.targetKind === "dir",
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));

const { reload, reuseEntries, useListing } = await import("./listing");
const { useStore } = await import("./store");

describe("reload", () => {
  beforeEach(() => {
    listDir.mockReset();
    useListing.setState({ path: "/d" });
  });

  it("coalesces a burst into one follow-up load", async () => {
    const resolvers: (() => void)[] = [];
    listDir.mockImplementation(() => new Promise((r) => resolvers.push(() => r([]))));
    const first = reload("/d");
    const burst = [reload("/d"), reload("/d"), reload("/d")];
    expect(burst[0]).toBe(burst[2]);
    await vi.waitFor(() => expect(resolvers).toHaveLength(1));
    resolvers[0]!();
    await first;
    await vi.waitFor(() => expect(resolvers).toHaveLength(2));
    resolvers[1]!();
    await Promise.all(burst);
    expect(listDir).toHaveBeenCalledTimes(2);
  });
});

describe("load", () => {
  const e = (name: string) => ({ name, path: `/d/${name}`, kind: "file", targetKind: "file", size: 1, modified: 0, created: 0, hidden: false });
  beforeEach(() => useListing.setState({ path: "/d" }));

  it("prunes vanished paths in this folder from the selection and cut set", async () => {
    useStore.setState({ selection: ["/d/a", "/d/b"], cut: ["/d/a", "/d/b", "/elsewhere/c"] });
    listDir.mockResolvedValue([e("a")]);
    await reload("/d");
    expect(useStore.getState().selection).toEqual(["/d/a"]);
    expect(useStore.getState().cut).toEqual(["/d/a", "/elsewhere/c"]);
  });

  it("clears the cut set once all of it is gone", async () => {
    useStore.setState({ cut: ["/d/x"] });
    listDir.mockResolvedValue([]);
    await reload("/d");
    expect(useStore.getState().cut).toBeNull();
  });

  it("releases the keyboard when the renamed row is no longer listed", async () => {
    useStore.setState({ renaming: "/d/gone" });
    listDir.mockResolvedValue([e("a")]);
    await reload("/d");
    expect(useStore.getState().renaming).toBeNull();
  });

  it("keeps renaming while its row is still listed", async () => {
    useStore.setState({ renaming: "/d/a" });
    listDir.mockResolvedValue([e("a")]);
    await reload("/d");
    expect(useStore.getState().renaming).toBe("/d/a");
  });

  it("clears the selection, anchor and rename when a folder with nothing to show fails", async () => {
    useListing.setState({ path: "/d", all: [], entries: [], error: null, loading: true });
    useStore.setState({ selection: ["/d/a"], anchor: "/d/a", renaming: "/d/a" });
    listDir.mockRejectedValue(new Error("denied"));
    await reload("/d");
    expect(useStore.getState()).toMatchObject({ selection: [], anchor: null, renaming: null });
    expect(useListing.getState().error).toContain("denied");
  });

  it("keeps the last listing and selection when a refresh fails", async () => {
    const a = e("a") as never;
    useListing.setState({ path: "/d", all: [a], entries: [a], error: null, loading: false });
    useStore.setState({ selection: ["/d/a"], anchor: "/d/a", renaming: null });
    listDir.mockRejectedValue(new Error("denied"));
    await reload("/d");
    expect(useStore.getState().selection).toEqual(["/d/a"]);
    expect(useListing.getState()).toMatchObject({ all: [a], entries: [a], loading: false });
    expect(useListing.getState().error).toContain("denied");
  });
});

describe("reuseEntries", () => {
  const e = (name: string, size = 1) => ({ name, path: `/d/${name}`, kind: "file", targetKind: "file", size, modified: 0, created: 0, hidden: false }) as never;
  it("keeps the previous array when nothing changed", () => {
    const prev = [e("a"), e("b")];
    expect(reuseEntries(prev, [e("a"), e("b")])).toBe(prev);
  });
  it("reuses unchanged entries and replaces changed ones", () => {
    const prev = [e("a"), e("b")];
    const next = reuseEntries(prev, [e("a"), e("b", 2)]);
    expect(next).not.toBe(prev);
    expect(next[0]).toBe(prev[0]);
    expect(next[1]).not.toBe(prev[1]);
  });
});
