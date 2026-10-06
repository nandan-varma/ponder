import { describe, expect, it } from "vitest";
import { boost, mergeLegacyFrecency, rankHits, rankRecents, recordVisit, type Visit } from "./visits";

const HOUR = 3_600_000;
const now = 1_000 * HOUR;

describe("visits", () => {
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

  it("forgets the oldest visits past the cap and ranks only recent folders", () => {
    let v: Record<string, Visit> = {};
    for (let i = 0; i < 3; i++) v = recordVisit(v, "/stale", now - 100 * HOUR);
    for (let i = 0; i < 505; i++) v = recordVisit(v, `/f${i}`, now + i);
    expect(Object.keys(v)).toHaveLength(500);
    expect(v["/stale"]).toBeUndefined();
    v = recordVisit(v, "/old", 0);
    expect(rankRecents(v, new Set(), 50, now + 600)).not.toContain("/old");
  });

  it("keeps opened files out of Recent", () => {
    const v = recordVisit(recordVisit({}, "/dir", now), "/a.pdf", now, true);
    expect(rankRecents(v, new Set(), 5, now)).toEqual(["/dir"]);
  });

  it("boost grows with visits and halves weekly", () => {
    expect(boost(undefined, now)).toBe(0);
    expect(boost({ count: 8, last: now }, now)).toBeGreaterThan(boost({ count: 1, last: now }, now));
    expect(boost({ count: 8, last: now }, now + 168 * HOUR)).toBeCloseTo(boost({ count: 8, last: now }, now) / 2, 0);
    expect(boost({ count: 1e6, last: now }, now)).toBe(40);
  });

  it("lets an often-opened file overtake a slightly better match", () => {
    let v: Record<string, Visit> = {};
    for (let i = 0; i < 4; i++) v = recordVisit(v, "/often.pdf", now, true);
    const ranked = rankHits([{ path: "/best.pdf", score: 100 }, { path: "/often.pdf", score: 90 }], v, now);
    expect(ranked.map((h) => h.path)).toEqual(["/often.pdf", "/best.pdf"]);
  });

  it("merges the legacy frecency store once", () => {
    localStorage.setItem("ponder-frecency", JSON.stringify({ "/d": { n: 2, at: 5 }, "/f.md": { n: 3, at: 7 } }));
    const v = mergeLegacyFrecency({ "/d": { count: 1, last: 9 } });
    expect(v).toEqual({ "/d": { count: 3, last: 9 }, "/f.md": { count: 3, last: 7, file: true } });
    expect(localStorage.getItem("ponder-frecency")).toBeNull();
  });
});
