/**
 * One visit log for everything the user goes to: folders navigated to (ranked
 * for the sidebar's Recent) and files opened or revealed (boosting search hits).
 */
export interface Visit {
  count: number;
  last: number;
  /** A file rather than a folder: boosts search but stays out of Recent. */
  file?: true;
}

export type Visits = Record<string, Visit>;

const HOUR = 3_600_000;
const HALF_LIFE = 7 * 24 * HOUR;
const KEEP = 500;
/** Recent ranks only this many most recently visited folders, so stale favourites age out. */
const RECENT_POOL = 40;

/** Recency-weighted visit count (Firefox-style frecency buckets). */
export function frecency({ count, last }: Visit, now: number) {
  const age = now - last;
  const weight = age < HOUR ? 4 : age < 24 * HOUR ? 2 : age < 7 * 24 * HOUR ? 1 : 0.25;
  return count * weight;
}

export function recordVisit(visits: Visits, path: string, now: number, file = false): Visits {
  const v: Visit = { count: (visits[path]?.count ?? 0) + 1, last: now };
  if (file) v.file = true;
  const next = { ...visits, [path]: v };
  const paths = Object.keys(next);
  if (paths.length <= KEEP) return next;
  for (const p of paths.sort((a, b) => next[b]!.last - next[a]!.last).slice(KEEP)) delete next[p];
  return next;
}

/**
 * Top folders by frecency. Frecency (unlike most-recent-first) barely moves
 * when you navigate, and the current folder is kept (highlighted) rather than
 * removed, so the section keeps a constant length.
 */
export function rankRecents(visits: Visits, exclude: Set<string>, limit: number, now: number) {
  return Object.entries(visits)
    .filter(([p, v]) => !v.file && !exclude.has(p))
    .sort(([, a], [, b]) => b.last - a.last)
    .slice(0, RECENT_POOL)
    .sort(([a, va], [b, vb]) => frecency(vb, now) - frecency(va, now) || vb.last - va.last || a.localeCompare(b))
    .slice(0, limit)
    .map(([p]) => p);
}

/** Drops a folder from the log (it no longer exists). */
export function forgetVisit(visits: Visits, path: string): Visits {
  if (!(path in visits)) return visits;
  const { [path]: _gone, ...rest } = visits;
  return rest;
}

/**
 * A Recent list frozen at launch: the folders keep the order they had, ones that are
 * no longer eligible drop out, and folders visited since append at the end. A new arrival
 * makes room by dropping the last frozen entry, so navigating never reshuffles the section.
 */
export function stableRecents(frozen: string[], ranked: string[], limit: number) {
  const eligible = new Set(ranked);
  const kept = frozen.filter((p) => eligible.has(p));
  const seen = new Set(frozen);
  const added = ranked.filter((p) => !seen.has(p)).slice(0, limit);
  return [...kept.slice(0, Math.max(0, limit - added.length)), ...added];
}

/** Search boost up to ~40 points: grows with log(count), halves every week since the last visit. */
export function boost(v: Visit | undefined, now: number): number {
  if (!v) return 0;
  return Math.round(Math.min(40, 12 * Math.log2(1 + v.count)) * 0.5 ** ((now - v.last) / HALF_LIFE));
}

/** Orders backend hits (fuzzy score + type/depth/recency priors) after adding the visit boost. */
export const rankHits = <T extends { path: string; score: number }>(hits: T[], visits: Visits, now = Date.now()) =>
  hits
    .map((h) => ({ h, s: h.score + boost(visits[h.path], now) }))
    .sort((a, b) => b.s - a.s)
    .map((x) => x.h);
