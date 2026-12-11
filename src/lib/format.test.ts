import { describe, expect, it } from "vitest";
import type { Entry } from "./api";
import { defaultAsc, formatAge, formatDate, formatSize, sortEntries } from "./format";
import { ancestors, basename, dirname, tildify } from "./path";

const e = (name: string, dir = false, size = 0, modified = 0): Entry => ({
  name, path: `/x/${name}`, kind: dir ? "dir" : "file", targetKind: dir ? "dir" : "file",
  size, modified, created: 0, hidden: false,
});

describe("sortEntries", () => {
  it("puts folders first and sorts names naturally", () => {
    const out = sortEntries([e("file10"), e("b", true), e("file2"), e("a", true)], { key: "name", asc: true });
    expect(out.map((x) => x.name)).toEqual(["a", "b", "file2", "file10"]);
  });
  it("sorts descending by size, keeping folders on top", () => {
    const out = sortEntries([e("s", false, 1), e("d", true), e("l", false, 9)], { key: "size", asc: false });
    expect(out.map((x) => x.name)).toEqual(["d", "l", "s"]);
  });
});

it("starts text sorts ascending and dates and sizes descending", () => {
  expect(defaultAsc("name")).toBe(true);
  expect(defaultAsc("kind")).toBe(true);
  expect(defaultAsc("ext")).toBe(true);
  expect(defaultAsc("modified")).toBe(false);
  expect(defaultAsc("created")).toBe(false);
  expect(defaultAsc("size")).toBe(false);
});

it("formats sizes in decimal units", () => {
  expect(formatSize(1)).toBe("1 byte");
  expect(formatSize(1500)).toBe("1.5 KB");
  expect(formatSize(2_000_000_000)).toBe("2 GB");
});

it("formats sizes in binary units when asked", () => {
  expect(formatSize(1023, "binary")).toBe("1023 bytes");
  expect(formatSize(1024, "binary")).toBe("1 KiB");
  expect(formatSize(1536, "binary")).toBe("1.5 KiB");
  expect(formatSize(1024 * 1024, "binary")).toBe("1 MiB");
});

it("formats relative days", () => {
  const now = new Date(2026, 9, 5, 12);
  expect(formatDate(new Date(2026, 9, 5, 9).getTime(), now)).toMatch(/^Today at/);
  expect(formatDate(new Date(2026, 9, 4, 9).getTime(), now)).toMatch(/^Yesterday at/);
});

it("handles paths", () => {
  expect(basename("/a/b/")).toBe("b");
  expect(dirname("/a/b")).toBe("/a");
  expect(dirname("/a")).toBe("/");
  expect(ancestors("/a/b")).toEqual(["/", "/a", "/a/b"]);
  expect(tildify("/Users/me/dev", "/Users/me")).toBe("~/dev");
  expect(tildify("/Users/meow", "/Users/me")).toBe("/Users/meow");
});

it("formats compact ages", () => {
  const now = new Date(2026, 9, 5, 12);
  expect(formatAge(now.getTime() - 30_000, now)).toBe("just now");
  expect(formatAge(now.getTime() - 5 * 60_000, now)).toBe("5m ago");
  expect(formatAge(new Date(2026, 9, 5, 9).getTime(), now)).toBe("3h ago");
  expect(formatAge(new Date(2026, 9, 4, 9).getTime(), now)).toBe("yesterday");
  expect(formatAge(new Date(2026, 9, 1).getTime(), now)).toBe("4 days ago");
});

describe("sortEntries extra keys", () => {
  it("sorts by created", () => {
    const a = { ...e("a"), created: 5 };
    const b = { ...e("b"), created: 1 };
    expect(sortEntries([a, b], { key: "created", asc: true }).map((x) => x.name)).toEqual(["b", "a"]);
  });
  it("sorts by extension, then name", () => {
    const out = sortEntries([e("z.ts"), e("a.rs"), e("b.ts"), e("Makefile")], { key: "ext", asc: true });
    expect(out.map((x) => x.name)).toEqual(["Makefile", "a.rs", "b.ts", "z.ts"]);
  });
});
