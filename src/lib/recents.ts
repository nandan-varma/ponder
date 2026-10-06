export interface Visit {
  count: number;
  last: number;
}

const HOUR = 3_600_000;
const KEEP = 40;

/** Recency-weighted visit count (Firefox-style frecency buckets). */
export function frecency({ count, last }: Visit, now: number) {
  const age = now - last;
  const weight = age < HOUR ? 4 : age < 24 * HOUR ? 2 : age < 7 * 24 * HOUR ? 1 : 0.25;
  return count * weight;
}

export function recordVisit(visits: Record<string, Visit>, path: string, now: number): Record<string, Visit> {
  const next = { ...visits, [path]: { count: (visits[path]?.count ?? 0) + 1, last: now } };
  const paths = Object.keys(next);
  if (paths.length <= KEEP) return next;
  const oldest = paths.sort((a, b) => next[b]!.last - next[a]!.last).slice(KEEP);
  for (const p of oldest) delete next[p];
  return next;
}

/**
 * Top folders by frecency. Frecency (unlike most-recent-first) barely moves
 * when you navigate, and the current folder is kept (highlighted) rather than
 * removed, so the section keeps a constant length.
 */
export function rankRecents(visits: Record<string, Visit>, exclude: Set<string>, limit: number, now: number) {
  return Object.entries(visits)
    .filter(([p]) => !exclude.has(p))
    .sort(([a, va], [b, vb]) => frecency(vb, now) - frecency(va, now) || vb.last - va.last || a.localeCompare(b))
    .slice(0, limit)
    .map(([p]) => p);
}
