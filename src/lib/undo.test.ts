import { beforeEach, expect, test, vi } from "vitest";

const relocate = vi.fn(async (pairs: [string, string][]) => ({ moved: pairs }));
const trash = vi.fn(async (paths: string[]) => ({ items: paths.map((p): [string, string] => [p, `/T${p}`]) }));
vi.mock("./api", () => ({ api: { relocate: (p: [string, string][]) => relocate(p), trash: (p: string[]) => trash(p) } }));
vi.mock("./listing", () => ({ reload: async () => {}, useListing: { getState: () => ({ path: "/d", entries: [] }) } }));
vi.mock("./store", () => ({ useStore: { getState: () => ({ select: () => {}, selection: [] }) } }));
vi.mock("./toast", () => ({ toast: () => {} }));

const { record, recordTransfer, step, useJournal, canRedo, canUndo } = await import("./undo");

beforeEach(() => {
  relocate.mockClear();
  trash.mockClear();
  useJournal.setState({ done: [], undone: [] });
});

test("undoing a move moves items back in reverse order; redo replays it", async () => {
  recordTransfer({ sources: ["/a/x", "/a/y"], created: ["/d/x", "/d/y"], replaced: [], cancelled: false, error: null }, true);
  await step(true);
  expect(relocate.mock.calls.slice(-2).map(([pairs]) => pairs)).toEqual([[["/d/y", "/a/y"]], [["/d/x", "/a/x"]]]);
  expect(canUndo()).toBe(false);
  await step(false);
  expect(relocate.mock.calls.slice(-2).map(([pairs]) => pairs)).toEqual([[["/a/x", "/d/x"]], [["/a/y", "/d/y"]]]);
  expect(canRedo()).toBe(false);
});

test("undoing a replacing copy trashes the copy, then puts the replaced item back", async () => {
  recordTransfer({ sources: ["/a/f"], created: ["/d/f"], replaced: [["/d/f", "/T1"]], cancelled: false, error: null }, false);
  await step(true);
  expect(trash).toHaveBeenCalledWith(["/d/f"]);
  expect(relocate).toHaveBeenLastCalledWith([["/T1", "/d/f"]]);
});

test("undoing a create trashes it; redo puts it back from the Trash", async () => {
  record("New Folder", { t: "create", paths: ["/d/n"] });
  await step(true);
  expect(trash).toHaveBeenCalledWith(["/d/n"]);
  await step(false);
  expect(relocate).toHaveBeenLastCalledWith([["/T/d/n", "/d/n"]]);
});

test("redoing a trash tracks the new Trash location", async () => {
  record("Trash", { t: "trash", pairs: [["/d/f", "/T1"]] });
  await step(true);
  expect(relocate).toHaveBeenLastCalledWith([["/T1", "/d/f"]]);
  await step(false);
  await step(true);
  expect(relocate).toHaveBeenLastCalledWith([["/T/d/f", "/d/f"]]);
});

test("moves into the same folder and empty ops aren't journaled; new ops clear redo", async () => {
  recordTransfer({ sources: ["/d/x"], created: ["/d/x"], replaced: [], cancelled: false, error: null }, true);
  expect(canUndo()).toBe(false);
  record("A", { t: "create", paths: ["/d/a"] });
  await step(true);
  expect(canRedo()).toBe(true);
  record("B", { t: "create", paths: ["/d/b"] });
  expect(canRedo()).toBe(false);
});

test("a failed undo remains retryable", async () => {
  record("A", { t: "move", pairs: [["/a", "/b"]] });
  relocate.mockRejectedValueOnce(new Error("exists"));
  await step(true);
  expect(canUndo()).toBe(true);
  expect(canRedo()).toBe(false);
  await step(true);
  expect(canUndo()).toBe(false);
});

test("a second press while an undo runs doesn't replay the same op", async () => {
  record("A", { t: "move", pairs: [["/a", "/b"]] });
  await Promise.all([step(true), step(true)]);
  expect(relocate).toHaveBeenCalledTimes(1);
  expect(canRedo()).toBe(true);
});

test("a partial undo keeps completed and remaining moves on opposite stacks", async () => {
  record("A", { t: "move", pairs: [["/a", "/b"], ["/c", "/d"]] });
  relocate.mockResolvedValueOnce({ moved: [["/d", "/c"]] }).mockRejectedValueOnce(new Error("exists"));
  await step(true);
  expect(canUndo()).toBe(true);
  expect(canRedo()).toBe(true);
  expect(useJournal.getState().done.at(-1)?.steps).toEqual([{ t: "move", pairs: [["/a", "/b"]] }]);
  expect(useJournal.getState().undone.at(-1)?.steps).toEqual([{ t: "move", pairs: [["/c", "/d"]] }]);
});
