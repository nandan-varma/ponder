import { convertFileSrc, invoke } from "@tauri-apps/api/core";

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
}

export interface Place {
  name: string;
  path: string;
  icon: string;
}

export interface GitInfo {
  root: string;
  branch: string | null;
  status: Record<string, GitStatus>;
}

export type GitStatus = "M" | "A" | "D" | "R" | "U" | "?";

export interface Hit {
  path: string;
  rel: string;
  isDir: boolean;
  score: number;
  indices: number[];
}

export interface TextPreview {
  text: string;
  truncated: boolean;
}

export interface App {
  name: string;
  path: string;
}

export const isDir = (e: Pick<Entry, "targetKind">) => e.targetKind === "dir";

export const api = {
  places: () => invoke<[Place[], Place[]]>("places"),
  listDir: (path: string) => invoke<Entry[]>("list_dir", { path }),
  stat: (path: string) => invoke<Entry>("stat", { path }),
  createDir: (parent: string, name = "untitled folder") => invoke<string>("create_dir", { parent, name }),
  createFile: (parent: string, name = "untitled.txt") => invoke<string>("create_file", { parent, name }),
  rename: (path: string, name: string) => invoke<string>("rename", { path, name }),
  trash: (paths: string[]) => invoke<void>("trash", { paths }),
  copy: (paths: string[], dest: string) => invoke<string[]>("copy", { paths, dest }),
  move: (paths: string[], dest: string) => invoke<string[]>("move_items", { paths, dest }),
  readText: (path: string, max = 256 * 1024) => invoke<TextPreview | null>("read_text", { path, max }),
  gitInfo: (dir: string) => invoke<GitInfo | null>("git_info", { dir }),
  /** `null` when superseded by a newer search. */
  search: (root: string, query: string, limit = 80) => invoke<Hit[] | null>("search", { root, query, limit }),
  watch: (id: string, path: string) => invoke<void>("watch", { id, path }),
  unwatch: (id: string) => invoke<void>("unwatch", { id }),
  /** Resolves to whether the panel is visible afterwards. */
  quickLook: (paths: string[], index: number, action: "toggle" | "update" | "close") =>
    invoke<boolean>("quick_look", { paths, index, action }),
  /** Shows the system Share menu at the mouse cursor. */
  share: (paths: string[]) => invoke<void>("share", { paths }),
  /** Apps that can open `path`, default first. */
  openWithApps: (path: string) => invoke<App[]>("open_with_apps", { path }),
  pasteboardWrite: (paths: string[]) => invoke<boolean>("pasteboard_write", { paths }),
  pasteboardRead: () => invoke<string[]>("pasteboard_read"),
  dragIcon: (path: string) => invoke<string>("drag_icon", { path }),
};

export const iconUrl = (path: string, size = 32) =>
  `${convertFileSrc(path, "icon")}?s=${size * window.devicePixelRatio}`;

export const assetUrl = (path: string) => convertFileSrc(path);
