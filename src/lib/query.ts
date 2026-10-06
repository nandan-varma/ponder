import { isDir, type Entry } from "./api";
import { extname } from "./path";

/** Structured search filters; the backend applies the same fields to its deep walk. */
export interface Filters {
  exts?: string[];
  /** true: folders only, false: files only. */
  dir?: boolean;
  minSize?: number;
  maxSize?: number;
  /** Seconds since last modification. */
  minAge?: number;
  maxAge?: number;
  /** Walk dotfiles too; set from "show hidden", not parsed from the query. */
  hidden?: boolean;
  /** Finder tag name, case-insensitive (`tag:red`). */
  tag?: string;
  /** Grep file contents too (default); a setting, not parsed from the query. */
  contents?: boolean;
}

export const KINDS: Record<string, string[]> = {
  image: ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "ico", "heic", "tiff", "psd"],
  video: ["mp4", "mov", "webm", "m4v", "mkv", "avi"],
  audio: ["mp3", "wav", "m4a", "aac", "flac", "ogg"],
  pdf: ["pdf"],
  doc: ["pdf", "doc", "docx", "pages", "key", "numbers", "xlsx", "xls", "pptx", "csv", "md", "txt", "rtf", "epub"],
  archive: ["zip", "tar", "gz", "tgz", "bz2", "xz", "7z", "rar", "dmg", "jar"],
  code: ["rs", "ts", "tsx", "js", "jsx", "mjs", "py", "go", "swift", "c", "h", "cpp", "java", "kt", "rb", "sh", "lua", "php", "cs", "zig"],
  config: ["json", "toml", "yaml", "yml", "ini", "env", "plist", "xml"],
};

const SIZE_UNITS: Record<string, number> = { "": 1, b: 1, k: 1e3, kb: 1e3, m: 1e6, mb: 1e6, g: 1e9, gb: 1e9 };
const AGE_UNITS: Record<string, number> = { h: 3600, d: 86400, w: 604800, mo: 2592000, y: 31536000 };

export interface Query {
  /** What's left after removing filter tokens; matched fuzzily against names and literally in contents. */
  text: string;
  filters: Filters;
  /** Whether any filter token was recognised. */
  filtered: boolean;
}

/** Splits `ext:ts kind:image size:>10mb modified:<7d foo` into filters and free text. */
export function parseQuery(raw: string): Query {
  const filters: Filters = {};
  const words: string[] = [];
  for (const word of raw.trim().split(/\s+/).filter(Boolean)) {
    if (!apply(filters, word)) words.push(word);
  }
  return { text: words.join(" "), filters, filtered: Object.keys(filters).length > 0 };
}

function apply(f: Filters, word: string): boolean {
  const m = /^(\w+):(.+)$/.exec(word);
  if (!m) return false;
  const [, key, value] = m as unknown as [string, string, string];
  switch (key.toLowerCase()) {
    case "ext":
      f.exts = [...(f.exts ?? []), ...value.toLowerCase().split(",").map((e) => e.replace(/^\./, ""))];
      return true;
    case "kind":
    case "type": {
      const k = value.toLowerCase();
      if (k === "folder" || k === "dir" || k === "file") {
        f.dir = k !== "file";
        return true;
      }
      const exts = KINDS[k];
      if (!exts) return false;
      f.exts = [...(f.exts ?? []), ...exts];
      f.dir = false;
      return true;
    }
    case "size": {
      const s = /^([<>])(\d+(?:\.\d+)?)([a-z]*)$/i.exec(value);
      const unit = s && SIZE_UNITS[s[3]!.toLowerCase()];
      if (!s || unit === undefined) return false;
      f[s[1] === ">" ? "minSize" : "maxSize"] = Number(s[2]) * unit!;
      return true;
    }
    case "tag":
      f.tag = value;
      return true;
    case "modified":
    case "mod": {
      const s = /^([<>])(\d+)(h|d|w|mo|y)$/i.exec(value);
      if (!s) return false;
      // modified:<7d means "less than 7 days ago", i.e. a maximum age.
      f[s[1] === "<" ? "maxAge" : "minAge"] = Number(s[2]) * AGE_UNITS[s[3]!.toLowerCase()]!;
      return true;
    }
  }
  return false;
}

/** Whether a listed entry passes the filters (`now` in ms). */
export function matchesFilters(e: Entry, f: Filters, now = Date.now()): boolean {
  const dir = isDir(e);
  if (f.dir !== undefined && f.dir !== dir) return false;
  if (f.exts && (dir || !f.exts.includes(extname(e.name)))) return false;
  if (f.minSize !== undefined && (dir || e.size < f.minSize)) return false;
  if (f.maxSize !== undefined && (dir || e.size > f.maxSize)) return false;
  if (f.tag && !e.tags?.some((t) => t.name.toLowerCase() === f.tag!.toLowerCase())) return false;
  const age = (now - e.modified) / 1000;
  if (f.minAge !== undefined && age < f.minAge) return false;
  if (f.maxAge !== undefined && age > f.maxAge) return false;
  return true;
}
