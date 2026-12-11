/**
 * Where the user left each folder: scroll offset and cursor. Session only; bounded so
 * browsing hundreds of folders doesn't grow without end.
 */
export interface ScrollMark {
  top: number;
  /** The selected row when the folder was left. */
  cursor?: string;
}

const LIMIT = 200;
const marks = new Map<string, ScrollMark>();

/** Marks are per view: a list offset is pixels, a grid offset is rows of tiles. */
export const scrollKey = (view: "list" | "grid", path: string) => `${view}:${path}`;

export const scrollMark = (key: string) => marks.get(key);

/** Saves a mark, dropping the oldest once over the limit (Map iterates in insertion order). */
export function rememberScroll(key: string, mark: ScrollMark) {
  marks.delete(key);
  marks.set(key, mark);
  while (marks.size > LIMIT) marks.delete(marks.keys().next().value!);
}

export function forgetScroll(key: string) {
  marks.delete(key);
}

export function clearScrollMemory() {
  marks.clear();
}

/** Test hook: the number of folders remembered. */
export const scrollMemorySize = () => marks.size;
