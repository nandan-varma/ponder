import { Channel, convertFileSrc, invoke as tauriInvoke, type InvokeArgs } from "@tauri-apps/api/core";
import { log } from "./log";
import { openUrl } from "@tauri-apps/plugin-opener";
import type { Anchor } from "./bindings/Anchor";
import type { App } from "./bindings/App";
import type { ArchiveEntry } from "./bindings/ArchiveEntry";
import type { ArchiveListing } from "./bindings/ArchiveListing";
import type { CopyProgress } from "./bindings/CopyProgress";
import type { Entry } from "./bindings/Entry";
import type { Event as SearchEvent } from "./bindings/Event";
import type { Filters } from "./bindings/Filters";
import type { GitInfo } from "./bindings/GitInfo";
import type { GitStatus } from "./bindings/GitStatus";
import type { Hit } from "./bindings/Hit";
import type { Kind } from "./bindings/Kind";
import type { LineHit } from "./bindings/LineHit";
import type { PanelKey } from "./bindings/PanelKey";
import type { Place } from "./bindings/Place";
import type { Relocated } from "./bindings/Relocated";
import type { Resolve } from "./bindings/Resolve";
import type { Tag } from "./bindings/Tag";
import type { TextPreview } from "./bindings/TextPreview";
import type { Transferred } from "./bindings/Transferred";
import type { Trashed } from "./bindings/Trashed";

/** Commands slower than this are worth a line in the log when chasing a laggy interaction. */
const SLOW_MS = 150;

/**
 * Every command goes through here: each is timed (slow ones are logged) and each failure
 * is logged once, with the command that raised it, so call sites must not log it again.
 */
function invoke<T>(cmd: string, args?: InvokeArgs): Promise<T> {
  const start = performance.now();
  return tauriInvoke<T>(cmd, args).then(
    (result) => {
      const ms = performance.now() - start;
      if (ms > SLOW_MS) log.info(`slow ${cmd} ${Math.round(ms)}ms`);
      return result;
    },
    (e: unknown) => {
      log.warn(cmd, e);
      throw e;
    },
  );
}

/** IPC payloads, generated from the Rust structs by ts-rs; `cargo test` regenerates them. */
export type {
  Anchor,
  App,
  ArchiveEntry,
  ArchiveListing,
  CopyProgress,
  Entry,
  Filters,
  GitInfo,
  GitStatus,
  Hit,
  Kind,
  LineHit,
  PanelKey,
  Place,
  Relocated,
  Resolve,
  SearchEvent,
  Tag,
  TextPreview,
  Transferred,
  Trashed,
};

export const isDir = (e: Pick<Entry, "targetKind">) => e.targetKind === "dir";
/** A macOS application bundle: a folder that opens as an app, so it's never browsed into. */
export const isApp = (e: Pick<Entry, "name" | "targetKind">) => isDir(e) && e.name.endsWith(".app");

export const api = {
  places: () => invoke<[Place[], Place[]]>("places"),
  eject: (path: string) => invoke<void>("eject", { path }),
  listDir: (path: string) => invoke<Entry[]>("list_dir", { path }),
  stat: (path: string) => invoke<Entry>("stat", { path }),
  createDir: (parent: string, name = "untitled folder") => invoke<string>("create_dir", { parent, name }),
  createFile: (parent: string, name = "untitled.txt") => invoke<string>("create_file", { parent, name }),
  rename: (path: string, name: string) => invoke<string>("rename", { path, name }),
  /** Moves items to the Trash, resolving to where each landed even when a later one fails. */
  trash: (paths: string[]) => invoke<Trashed>("trash", { paths }),
  /** Moves each `[from, to]` to exactly `to`; never overwrites. */
  relocate: (pairs: [string, string][]) => invoke<Relocated>("relocate", { pairs }),
  /** Sources whose name is already taken in `dest`. */
  conflicts: (paths: string[], dest: string) => invoke<string[]>("conflicts", { paths, dest }),
  /** True when a move of any of `paths` into `dest` crosses volumes, so it copies rather than renames. */
  crossVolume: (paths: string[], dest: string) => invoke<boolean>("cross_volume", { paths, dest }),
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
  quickLook: (paths: string[], frames: (Anchor | null)[], index: number, action: "toggle" | "update" | "close") =>
    invoke<boolean>("quick_look", { paths, frames, index, action }),
  /** Shows the system Share menu below `anchor` (window coordinates, CSS px). */
  share: (paths: string[], anchor: Anchor) =>
    invoke<void>("share", { paths, anchor }),
  /** Apps that can open `path`, default first. */
  openWithApps: (path: string) => invoke<App[]>("open_with_apps", { path }),
  pasteboardWrite: (paths: string[]) => invoke<boolean>("pasteboard_write", { paths }),
  pasteboardRead: () => invoke<string[]>("pasteboard_read"),
  dragIcon: (path: string) => invoke<string>("drag_icon", { path }),
  setGlassBlur: (radius: number) => invoke<void>("set_glass_blur", { radius }),
  fullDiskAccess: () => invoke<boolean>("full_disk_access"),
};

export const iconUrl = (path: string, size = 32) =>
  `${convertFileSrc(path, "icon")}?s=${size * window.devicePixelRatio}`;

export const assetUrl = (path: string) => convertFileSrc(path);

/** A small Quick Look thumbnail, cached natively; `modified` busts the cache when the file changes. */
export const thumbUrl = (path: string, size: number, modified: number) =>
  `${convertFileSrc(path, "thumb")}?s=${Math.round(size * window.devicePixelRatio)}&m=${modified}`;

/** The Full Disk Access pane: macOS grants that access only through System Settings. */
export const openPrivacySettings = () => openUrl("x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles");
