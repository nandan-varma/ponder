import type { SortKey } from "./format";

/** Optional list-view columns; Name is always present and takes the remaining width. */
export type ColumnId = "modified" | "created" | "size" | "kind" | "ext" | "git";

export interface ColumnDef {
  id: ColumnId;
  label: string;
  /** Unset for columns that can't be sorted from the list alone. */
  sort?: SortKey;
  right?: boolean;
  min: number;
  width: number;
}

export const COLUMNS: Record<ColumnId, ColumnDef> = {
  modified: { id: "modified", label: "Modified", sort: "modified", min: 70, width: 110 },
  created: { id: "created", label: "Created", sort: "created", min: 70, width: 110 },
  size: { id: "size", label: "Size", sort: "size", right: true, min: 56, width: 84 },
  kind: { id: "kind", label: "Kind", sort: "kind", min: 60, width: 120 },
  ext: { id: "ext", label: "Extension", sort: "ext", min: 48, width: 72 },
  git: { id: "git", label: "Git", min: 36, width: 44 },
};

export const COLUMN_IDS = Object.keys(COLUMNS) as ColumnId[];
export const DEFAULT_COLUMNS: ColumnId[] = ["modified", "size"];
export const NAME_MIN = 160;
const MAX = 600;
/** Horizontal cell padding (px-2 on both sides) plus a little slack. */
const CELL_PAD = 20;

export const clampWidth = (id: ColumnId, w: number) => Math.round(Math.min(MAX, Math.max(COLUMNS[id].min, w)));

export const columnWidth = (id: ColumnId, widths: Partial<Record<ColumnId, number>>) => widths[id] ?? COLUMNS[id].width;

/** CSS grid template for Name + the given columns. */
export const gridTemplate = (cols: ColumnId[], widths: Partial<Record<ColumnId, number>>) =>
  [`minmax(${NAME_MIN}px,1fr)`, ...cols.map((c) => `${columnWidth(c, widths)}px`)].join(" ");

/** Width that fits the widest of `texts`, given a text measurer. */
export const fitWidth = (id: ColumnId, texts: Iterable<string>, measure: (s: string) => number) => {
  let max = measure(COLUMNS[id].label);
  for (const t of texts) max = Math.max(max, measure(t));
  return clampWidth(id, max + CELL_PAD);
};

/** Shows or hides a column, keeping the user's order. */
export const toggleColumn = (cols: ColumnId[], id: ColumnId) =>
  cols.includes(id) ? cols.filter((c) => c !== id) : [...cols, id];
