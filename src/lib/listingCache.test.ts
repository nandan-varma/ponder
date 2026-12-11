import { beforeEach, describe, expect, it } from "vitest";
import { cachedListing, clearListings, forgetListing, listingCacheSize, rememberListing } from "./listingCache";

const listing = (path: string, n = 0) => ({ path, entries: [], git: null, sortKey: String(n) });

describe("listing cache", () => {
  beforeEach(() => clearListings());

  it("returns what a folder last listed", () => {
    const l = listing("/a", 1);
    rememberListing(l);
    expect(cachedListing("/a")).toBe(l);
    expect(cachedListing("/b")).toBeUndefined();
  });

  it("keeps a repeated path at one entry and freshens it", () => {
    rememberListing(listing("/a", 1));
    const next = listing("/a", 2);
    rememberListing(next);
    expect(cachedListing("/a")).toBe(next);
    expect(listingCacheSize()).toBe(1);
  });

  it("drops the oldest folder past the limit", () => {
    for (let i = 0; i < 22; i++) rememberListing(listing(`/${i}`, i));
    expect(listingCacheSize()).toBe(20);
    expect(cachedListing("/0")).toBeUndefined();
    expect(cachedListing("/21")).toBeDefined();
  });

  it("forgets a folder on request", () => {
    rememberListing(listing("/a"));
    forgetListing("/a");
    expect(cachedListing("/a")).toBeUndefined();
  });
});
