import { beforeEach, describe, expect, it } from "vitest";
import { clearScrollMemory, forgetScroll, rememberScroll, scrollKey, scrollMark, scrollMemorySize } from "./scrollMemory";

describe("scroll memory", () => {
  beforeEach(() => clearScrollMemory());

  it("remembers an offset and cursor per view and path", () => {
    rememberScroll(scrollKey("list", "/a"), { top: 120, cursor: "/a/x" });
    rememberScroll(scrollKey("grid", "/a"), { top: 3 });
    expect(scrollMark(scrollKey("list", "/a"))).toEqual({ top: 120, cursor: "/a/x" });
    expect(scrollMark(scrollKey("grid", "/a"))).toEqual({ top: 3 });
    expect(scrollMark(scrollKey("list", "/b"))).toBeUndefined();
  });

  it("replaces a mark without growing", () => {
    rememberScroll("/a", { top: 1 });
    rememberScroll("/a", { top: 2 });
    expect(scrollMark("/a")).toEqual({ top: 2 });
    expect(scrollMemorySize()).toBe(1);
  });

  it("drops the oldest mark past the limit", () => {
    for (let i = 0; i < 205; i++) rememberScroll(`/${i}`, { top: i });
    expect(scrollMemorySize()).toBe(200);
    expect(scrollMark("/0")).toBeUndefined();
    expect(scrollMark("/204")).toEqual({ top: 204 });
  });

  it("forgets a mark on request", () => {
    rememberScroll("/a", { top: 1 });
    forgetScroll("/a");
    expect(scrollMark("/a")).toBeUndefined();
  });
});
