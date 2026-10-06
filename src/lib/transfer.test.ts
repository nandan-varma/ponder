import { expect, test, vi } from "vitest";

vi.mock("./api", () => ({ api: {} }));
vi.mock("./undo", () => ({ recordTransfer: () => {} }));
vi.mock("./toast", () => ({ attempt: async (f: () => unknown) => f() }));

const { resolveConflicts } = await import("./transfer");

test("asks per conflict until 'apply to all'", async () => {
  const prompt = vi
    .fn()
    .mockResolvedValueOnce({ resolve: "skip", all: false })
    .mockResolvedValueOnce({ resolve: "replace", all: true });
  const r = await resolveConflicts(["/a", "/b", "/c"], "/d", prompt);
  expect(r).toEqual({ "/a": "skip", "/b": "replace", "/c": "replace" });
  expect(prompt).toHaveBeenCalledTimes(2);
  expect(prompt).toHaveBeenLastCalledWith("/b", "/d", 2);
});

test("cancel aborts the whole transfer", async () => {
  expect(await resolveConflicts(["/a"], "/d", async () => null)).toBeNull();
});
