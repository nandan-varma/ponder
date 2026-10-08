import { Channel, convertFileSrc, invoke as tauriInvoke, type InvokeArgs } from "@tauri-apps/api/core";
import { log } from "./log";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { Filters } from "./query";

/** Every command goes through here, so each failure is logged with the command that raised it. */
function invoke<T>(cmd: string, args?: InvokeArgs): Promise<T> {
  return tauriInvoke<T>(cmd, args).catch((e: unknown) => {
    log.warn(cmd, e);
    throw e;
  });
}

export type Kind = "dir" | "file" | "symlink";

export interface Entry {
  name: string;
  path: string;
  kind: Kind;
  targetKind: Kind;
  size: number;
  modified: number;
  created: number;
  hidden: boolean;
  /** Finder tags; absent when untagged. */
  tags?: Tag[];
}

export interface Tag {
  name: string;
  /** Finder label color: 0 none, 1 gray, 2 green, 3 purple, 4 blue, 5 yellow, 6 red, 7 orange. */
  color: number;
}

export interface Place {
  name: string;
  path: string;
  icon: string;
  ejectable: boolean;
}

export interface GitInfo {
  root: string;
  branch: string | null;
  status: Record<string, GitStatus>;
  /** Changed files in the whole repository. */
  dirty: number;
  /** Commits ahead of / behind upstream; null without one. */
  ahead: number | null;
  behind: number | null;
}

export type GitStatus = "M" | "A" | "D" | "R" | "U" | "?";

export interface Hit {
  path: string;
  rel: string;
  isDir: boolean;
  /** Fuzzy score plus type/depth/recency priors (see `rank.rs`). */
  score: number;
  indices: number[];
}

export interface LineHit {
  path: string;
  rel: string;
  line: number;
  text: string;
}

/** Names batches replace the previous one; content batches append. */
export type SearchEvent =
  | { kind: "names"; hits: Hit[]; done: boolean }
  | { kind: "content"; hits: LineHit[] }
  | { kind: "done" };

export interface TextPreview {
  text: string;
  truncated: boolean;
}

export interface ArchiveListing {
  entries: { name: string; size: number; isDir: boolean }[];
  truncated: boolean;
}

export interface App {
  name: string;
  path: string;
}

/** How to settle a name already taken in the destination. */
export type Resolve = "replace" | "keep" | "skip";

export interface Transferred {
  /** Sources transferred, aligned with `created`. */
  sources: string[];
  created: string[];
  /** Replaced items and where they went in the Trash. */
  replaced: [string, string][];
  cancelled?: boolean;
  /** A later item failed after `created` items had already completed. */
  error?: string;
}

export interface CopyProgress {
  copied: number;
  total: number;
  current: string;
}

export const isDir = (e: Pick<Entry, "targetKind">) => e.targetKind === "dir";

export const api = {
  places: () => invoke<[Place[], Place[]]>("places"),
  eject: (path: string) => invoke<void>("eject", { path }),
  listDir: (path: string) => invoke<Entry[]>("list_dir", { path }),
  stat: (path: string) => invoke<Entry>("stat", { path }),
  createDir: (parent: string, name = "untitled folder") => invoke<string>("create_dir", { parent, name }),
  createFile: (parent: string, name = "untitled.txt") => invoke<string>("create_file", { parent, name }),
  rename: (path: string, name: string) => invoke<string>("rename", { path, name }),
  /** Resolves to where each item landed in the Trash (in order). */
  trash: (paths: string[]) => invoke<string[]>("trash", { paths }),
  /** Moves each `[from, to]` to exactly `to`; fails rather than overwrite. */
  relocate: (pairs: [string, string][]) => invoke<void>("relocate", { pairs }),
  /** Sources whose name is already taken in `dest`. */
  conflicts: (paths: string[], dest: string) => invoke<string[]>("conflicts", { paths, dest }),
  /** Copies (or moves) into `dest`; collisions not in `resolutions` keep both. */
  transfer: (paths: string[], dest: string, mv: boolean, resolutions: Record<string, Resolve>, id: string, onProgress: (p: CopyProgress) => void) => {
    const channel = new Channel<CopyProgress>();
    channel.onmessage = onProgress;
    return invoke<Transferred>("transfer", { paths, dest, mv, resolutions, id, onProgress: channel });
  },
  cancelTransfer: (id: string) => invoke<void>("cancel_transfer", { id }),
  readText: (path: string, max = 256 * 1024) => invoke<TextPreview | null>("read_text", { path, max }),
  readBytes: (path: string, max: number) => invoke<number[]>("read_bytes", { path, max }),
  listArchive: (path: string) => invoke<ArchiveListing>("list_archive", { path }),
  compress: (paths: string[], parent: string) => invoke<string>("compress", { paths, parent }),
  /** Extracts any archive libarchive reads (zip, tar, gz, xz, 7z…) into a folder beside it. */
  extract: (path: string) => invoke<string>("extract", { path }),
  /** Finder's standard tags, localized, Gray … Orange. */
  tagLabels: () => invoke<Tag[]>("tag_labels"),
  setTag: (paths: string[], name: string, on: boolean) => invoke<void>("set_tag", { paths, name, on }),
  /** Everything Spotlight finds with the tag. */
  taggedFiles: (name: string) => invoke<Entry[]>("tagged_files", { name }),
  /** Empties the Trash through Finder. */
  emptyTrash: () => invoke<void>("empty_trash"),
  /** Finder's Get Info window for each item. */
  getInfo: (paths: string[]) => invoke<void>("get_info", { paths }),
  gitInfo: (dir: string) => invoke<GitInfo | null>("git_info", { dir }),
  gitStage: (paths: string[]) => invoke<void>("git_stage", { paths }),
  gitUnstage: (paths: string[]) => invoke<void>("git_unstage", { paths }),
  /** Restores to HEAD; untracked files go to the Trash. */
  gitDiscard: (paths: string[]) => invoke<void>("git_discard", { paths }),
  /** The item's page on the repo's web remote, if it has one. */
  gitRemoteUrl: (path: string) => invoke<string | null>("git_remote_url", { path }),
  /** Native alert; a destructive `action` is a warning that defaults to Cancel. */
  confirm: (message: string, info: string, action: string, destructive = true) =>
    invoke<boolean>("confirm", { message, info, action, destructive }),
  /** Streams results to `onEvent`; starting another search cancels this one. */
  search: (root: string, query: string, filters: Filters, onEvent: (e: SearchEvent) => void, limit = 60) => {
    const channel = new Channel<SearchEvent>();
    channel.onmessage = onEvent;
    return invoke<void>("search", { root, query, filters, limit, onEvent: channel });
  },
  cancelSearch: () => invoke<void>("cancel_search"),
  watch: (path: string) => invoke<void>("watch", { path }),
  /** Resolves to whether the panel is visible afterwards. */
  quickLook: (paths: string[], frames: ({ x: number; y: number; width: number; height: number } | null)[], index: number, action: "toggle" | "update" | "close") =>
    invoke<boolean>("quick_look", { paths, frames, index, action }),
  /** Shows the system Share menu below `anchor` (window coordinates, CSS px). */
  share: (paths: string[], anchor: { x: number; y: number; width: number; height: number }) =>
    invoke<void>("share", { paths, anchor }),
  /** Apps that can open `path`, default first. */
  openWithApps: (path: string) => invoke<App[]>("open_with_apps", { path }),
  pasteboardWrite: (paths: string[]) => invoke<boolean>("pasteboard_write", { paths }),
  pasteboardRead: () => invoke<string[]>("pasteboard_read"),
  dragIcon: (path: string) => invoke<string>("drag_icon", { path }),
  setGlassBlur: (radius: number) => invoke<void>("set_glass_blur", { radius }),
};

export const iconUrl = (path: string, size = 32) =>
  `${convertFileSrc(path, "icon")}?s=${size * window.devicePixelRatio}`;

export const assetUrl = (path: string) => convertFileSrc(path);

/** A small Quick Look thumbnail, cached natively; `modified` busts the cache when the file changes. */
export const thumbUrl = (path: string, size: number, modified: number) =>
  `${convertFileSrc(path, "thumb")}?s=${Math.round(size * window.devicePixelRatio)}&m=${modified}`;

/** The Full Disk Access pane: macOS grants that access only through System Settings. */
export const openPrivacySettings = () => openUrl("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles");
