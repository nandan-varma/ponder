/** A Settings page as the search field sees it: a label and the words its rows use. */
export interface SearchablePage {
  label: string;
  terms: string;
}

/** Pages whose label or search terms contain every word of `query`; all of them for an empty query. */
export function matchingPages<T extends SearchablePage>(pages: readonly T[], query: string): readonly T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return pages;
  return pages.filter((p) => words.every((w) => `${p.label} ${p.terms}`.toLowerCase().includes(w)));
}
