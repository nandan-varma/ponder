import { expect, test } from "vitest";
import { completePath, untildify } from "./path";

const names = ["Desktop", "Developer", "Documents", "Downloads", ".config"];

test("unique match completes with a slash", () => {
  expect(completePath("~/Doc", names).value).toBe("~/Documents/");
  expect(completePath("~/doc", names).value).toBe("~/Documents/");
});

test("ambiguous match extends to the common prefix", () => {
  const r = completePath("~/D", names);
  expect(r.value).toBe("~/D");
  expect(r.matches).toEqual(["Desktop", "Developer", "Documents", "Downloads"]);
  expect(completePath("~/De", names).value).toBe("~/De");
  expect(completePath("~/Dev", names).value).toBe("~/Developer/");
  expect(completePath("/x/", ["abc1", "abc2"]).value).toBe("/x/abc");
});

test("dotfiles only when the stem starts with a dot", () => {
  expect(completePath("~/", names).matches).not.toContain(".config");
  expect(completePath("~/.c", names).value).toBe("~/.config/");
});

test("no match leaves the input", () => {
  expect(completePath("~/zz", names)).toEqual({ value: "~/zz", matches: [] });
});

test("untildify", () => {
  expect(untildify(" ~/a/ ", "/Users/me")).toBe("/Users/me/a");
  expect(untildify("~", "/Users/me")).toBe("/Users/me");
  expect(untildify("/", "/Users/me")).toBe("/");
  expect(untildify("~x", "/Users/me")).toBe("~x");
});
