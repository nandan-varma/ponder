import type { Entry } from "./api";
import { isApp, isDir } from "./api";
import { extname } from "./path";

const sizeFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

/** Decimal units as Finder shows them (1 KB = 1000 bytes), or binary (1 KiB = 1024). */
export type SizeUnits = "decimal" | "binary";

const UNITS: Record<SizeUnits, { base: number; names: string[] }> = {
  decimal: { base: 1000, names: ["KB", "MB", "GB", "TB"] },
  binary: { base: 1024, names: ["KiB", "MiB", "GiB", "TiB"] },
};

export function formatSize(bytes: number, units: SizeUnits = "decimal") {
  const { base, names } = UNITS[units];
  if (bytes < base) return `${bytes} byte${bytes === 1 ? "" : "s"}`;
  let v = bytes / base;
  let i = 0;
  while (v >= base && i < names.length - 1) {
    v /= base;
    i++;
  }
  return `${sizeFmt.format(v)} ${names[i]}`;
}

const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const date = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

export function formatDate(ms: number, now = new Date()) {
  if (!ms) return "—";
  const d = new Date(ms);
  const days = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000);
  if (days === 0) return `Today at ${time.format(d)}`;
  if (days === 1) return `Yesterday at ${time.format(d)}`;
  return `${date.format(d)} at ${time.format(d)}`;
}

const short = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

/** Compact age for list columns: `now`, `5m`, `3h`, `yesterday`, `Mar 4`, `Mar 4, 2024`. */
export function formatAge(ms: number, now = new Date()) {
  if (!ms) return "—";
  const secs = (now.getTime() - ms) / 1000;
  if (secs < 60) return "just now";
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  const days = Math.round((startOfDay(now) - startOfDay(new Date(ms))) / 86_400_000);
  if (days === 0) return `${Math.floor(secs / 3600)}h ago`;
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  const d = new Date(ms);
  return d.getFullYear() === now.getFullYear() ? short.format(d) : date.format(d);
}

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

const KINDS: Record<string, string> = {
  ts: "TypeScript", tsx: "TypeScript JSX", js: "JavaScript", jsx: "JavaScript JSX", mjs: "JavaScript",
  rs: "Rust", py: "Python", go: "Go", swift: "Swift", rb: "Ruby", java: "Java", kt: "Kotlin",
  c: "C", h: "C Header", cpp: "C++", cs: "C#", php: "PHP", sh: "Shell Script", zsh: "Shell Script",
  json: "JSON", toml: "TOML", yaml: "YAML", yml: "YAML", xml: "XML", html: "HTML", css: "CSS",
  md: "Markdown", txt: "Plain Text", pdf: "PDF Document", png: "PNG Image", jpg: "JPEG Image",
  jpeg: "JPEG Image", gif: "GIF Image", svg: "SVG Image", webp: "WebP Image", heic: "HEIC Image",
  mp4: "MPEG-4 Movie", mov: "QuickTime Movie", mp3: "MP3 Audio", wav: "WAVE Audio", zip: "ZIP Archive",
  gz: "Gzip Archive", tar: "Tar Archive", dmg: "Disk Image", app: "Application", lock: "Lockfile",
};

export function kindLabel(e: Entry) {
  if (isApp(e)) return "Application";
  if (isDir(e)) return e.kind === "symlink" ? "Alias" : "Folder";
  const ext = extname(e.name);
  return KINDS[ext] ?? (ext ? `${ext.toUpperCase()} File` : "Document");
}

export type SortKey = "name" | "modified" | "created" | "size" | "kind" | "ext";
export interface Sort {
  key: SortKey;
  asc: boolean;
}

/** A column's first sort: text reads A→Z, dates and sizes start at the most recent or largest. */
export const defaultAsc = (key: SortKey) => key === "name" || key === "kind" || key === "ext";

/** Archives libarchive extracts, shown as an archive in the preview and offered Extract. */
export const ARCHIVE = /\.(zip|jar|whl|apk|ipa|epub|tar|tgz|tbz2|txz|gz|bz2|xz|7z|rar)$/i;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

interface Sortable {
  entry: Entry;
  /** 1 for folders, 0 for files: folders sort first when asked to. */
  folder: number;
  value: number | string;
}

const NUMERIC: SortKey[] = ["modified", "created", "size"];

/**
 * Folders first (unless `foldersFirst` is off), then by key; names compare naturally
 * (`file2` < `file10`). The compared values are computed once per entry: collating and
 * `kindLabel` inside the comparator made large folders noticeably slower.
 */
export function sortEntries(entries: Entry[], { key, asc }: Sort, foldersFirst = true) {
  const dir = asc ? 1 : -1;
  const value = (e: Entry) => {
    switch (key) {
      case "modified":
        return e.modified;
      case "created":
        return e.created;
      case "size":
        return e.size;
      case "kind":
        return kindLabel(e);
      case "ext":
        return extname(e.name);
      case "name":
        return e.name;
    }
  };
  const items: Sortable[] = entries.map((e) => ({ entry: e, folder: foldersFirst ? Number(isDir(e)) : 0, value: value(e) }));
  const numeric = NUMERIC.includes(key);
  items.sort((a, b) => {
    const byKey = numeric
      ? (a.value as number) - (b.value as number)
      : collator.compare(a.value as string, b.value as string);
    return b.folder - a.folder || dir * byKey || collator.compare(a.entry.name, b.entry.name);
  });
  return items.map((s) => s.entry);
}
