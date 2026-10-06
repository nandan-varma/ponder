/** Paths the user opened or revealed, boosted in search results. Small and persisted per device. */
const KEY = "ponder-frecency";
const MAX = 500;
const HALF_LIFE = 7 * 86_400_000;

type Visits = Record<string, { n: number; at: number }>;

let visits: Visits = load();

function load(): Visits {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Visits;
  } catch {
    return {};
  }
}

/** Up to ~40 points: grows with log(count), halves every week since the last visit. */
export function boost(path: string, now = Date.now(), v: Visits = visits): number {
  const e = v[path];
  if (!e) return 0;
  return Math.round(Math.min(40, 12 * Math.log2(1 + e.n)) * 0.5 ** ((now - e.at) / HALF_LIFE));
}

export function bump(path: string, now = Date.now()) {
  visits[path] = { n: (visits[path]?.n ?? 0) + 1, at: now };
  const keys = Object.keys(visits);
  if (keys.length > MAX) {
    keys.sort((a, b) => boost(a, now) - boost(b, now));
    for (const k of keys.slice(0, keys.length - MAX)) delete visits[k];
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(visits));
  } catch {
    /* storage unavailable: keep in memory */
  }
}

/** Orders backend hits (fuzzy score + type/depth/recency priors) after adding frecency. */
export const rankHits = <T extends { path: string; score: number }>(hits: T[], now = Date.now()) =>
  hits.map((h) => ({ h, s: h.score + boost(h.path, now) })).sort((a, b) => b.s - a.s).map((x) => x.h);
