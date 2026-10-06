import { describe, expect, it } from "vitest";
import { rankRecents, recordVisit, type Visit } from "./recents";

const HOUR = 3_600_000;
const now = 1_000 * HOUR;

describe("recents", () => {
  it("ranks frequent folders above a single recent visit", () => {
    let v: Record<string, Visit> = {};
    for (let i = 0; i < 5; i++) v = recordVisit(v, "/work", now - 2 * HOUR);
    v = recordVisit(v, "/once", now);
    expect(rankRecents(v, new Set(), 5, now)).toEqual(["/work", "/once"]);
  });

  it("keeps order stable when revisiting an already top folder", () => {
    let v: Record<string, Visit> = {};
    for (const p of ["/a", "/a", "/a", "/b", "/b", "/c"]) v = recordVisit(v, p, now);
    const before = rankRecents(v, new Set(), 5, now);
    v = recordVisit(v, "/a", now + 1);
    expect(rankRecents(v, new Set(), 5, now + 1)).toEqual(before);
  });

  it("excludes paths and caps the count", () => {
    let v: Record<string, Visit> = {};
    for (const p of ["/a", "/b", "/c", "/d"]) v = recordVisit(v, p, now);
    const out = rankRecents(v, new Set(["/b"]), 2, now);
    expect(out).toHaveLength(2);
    expect(out).not.toContain("/b");
  });

  it("forgets the oldest folders past the cap", () => {
    let v: Record<string, Visit> = {};
    for (let i = 0; i < 45; i++) v = recordVisit(v, `/f${i}`, now + i);
    expect(Object.keys(v)).toHaveLength(40);
    expect(v["/f0"]).toBeUndefined();
    expect(v["/f44"]).toBeDefined();
  });
});
