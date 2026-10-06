import { describe, expect, it } from "vitest";
import { boost, bump, rankHits } from "./frecency";

const DAY = 86_400_000;

describe("frecency", () => {
  it("grows with visits and decays with time", () => {
    const v = { "/a": { n: 1, at: 0 }, "/b": { n: 8, at: 0 } };
    expect(boost("/x", 0, v)).toBe(0);
    expect(boost("/b", 0, v)).toBeGreaterThan(boost("/a", 0, v));
    expect(boost("/b", 7 * DAY, v)).toBeCloseTo(boost("/b", 0, v) / 2, 0);
    expect(boost("/b", 0, { "/b": { n: 1e6, at: 0 } })).toBe(40);
  });

  it("lets an often-opened file overtake a slightly better match", () => {
    const now = Date.now();
    for (let i = 0; i < 4; i++) bump("/often.pdf", now);
    const ranked = rankHits([{ path: "/best.pdf", score: 100 }, { path: "/often.pdf", score: 90 }], now);
    expect(ranked.map((h) => h.path)).toEqual(["/often.pdf", "/best.pdf"]);
  });
});
