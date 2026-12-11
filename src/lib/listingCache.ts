import type { Entry, GitInfo } from "./api";

/**
 * What a folder last listed, so revisiting it paints instantly and revalidates in the
 * background. Bounded: only the folders visited lately are worth holding.
 */
export interface CachedListing {
  path: string;
  /** Sorted for `sortKey`; re-sorted only when the sort changed since. */
  entries: Entry[];
  git: GitInfo | null;
  sortKey: string;
}

const LIMIT = 20;
const cache = new Map<string, CachedListing>();

export const cachedListing = (path: string) => cache.get(path);

export function rememberListing(listing: CachedListing) {
  cache.delete(listing.path);
  cache.set(listing.path, listing);
  while (cache.size > LIMIT) cache.delete(cache.keys().next().value!);
}

export function forgetListing(path: string) {
  cache.delete(path);
}

export function clearListings() {
  cache.clear();
}

/** Test hook: how many folders are cached. */
export const listingCacheSize = () => cache.size;
